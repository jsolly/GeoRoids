import { SHIP } from '../../../shared/constants/gameplay';
import type { Position } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import { hexToRgba } from '../../utils/colorUtils';
import { crewCallsigns } from '../crewCallsigns';
import { inMarkerView, panelCovering, partnerTagReach } from './edgeMarkers';
import type { HudDamage } from './hudDamage';
import { HULL_CRITICAL, type HudCrewMember, type HudRescue, hullInk } from './hudModel';
import { formatClock, HUD_INK, type HudRect, RESCUE_INK, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The arc runs over the top of the ship from lower left to lower right, leaving room for the name. */
const ARC_START = Math.PI * 0.8;
const ARC_SPAN = Math.PI * 1.4;
/** A hit rings the ship this long, its arc burns red for `HIT_ARC_MS`, and its red figure rises for longer. */
const HIT_ARC_MS = 1500;
const HIT_RING_MS = 650;
/** Share of a full hull one blow must take for the loudest ring; a graze's is thin and faint. */
const FULL_BLOW = 0.2;
/** A blow under this share of the loudest shows its figure and a faint ring, but no hull arc. */
const GRAZE = 0.25;
const HIT_FIGURE_MS = 2000;
/** Hits closer together than this add into one figure instead of overprinting. */
const HIT_MERGE_MS = 420;
/** A hull reading stays up this long after a hit, then hides while the hull is sound. */
const READOUT_MS = 2600;
/** A hull at or above this share is sound: no percentage and no ring. */
const HULL_SOUND = 0.995;
/** The AI worker's hull green (`CREW_LOOK.worker`). */
const WORKER_INK = '#65D6A4';
const SPAWN_SHIELD_FRAMES = SHIP.INVINCIBILITY_DURATION_FRAMES;

interface TagMemory {
  health: number;
  hitAt: number;
  hitAmount: number;
  /** The name stands over the ship because your own hull is under it. */
  above: boolean;
  seen: boolean;
}

const screen = { x: 0, y: 0 };
/** Your own hull on screen this frame: no partner's name is laid over it. */
const ownHull = { x: 0, y: 0, r: 0 };
/** A name moved over the ship returns below once it would clear your hull by this many pixels. */
const NAME_RETURN_PX = 14;
const NAME_PX = { phone: 13, desktop: 14 } as const;

/**
 * Crew status at the point of action: a sound partner wears only a nameplate under the hull,
 * which steps clear of your own ship, and a hurt one a hull arc in their callsign color with a
 * percentage; your own ship wears a slim arc only while it is hurt, so no ring outweighs a hull. A spawn
 * shield shows as a bubble, and a hit rings the ship red, points a crescent at what hit you and
 * throws the damage out as a large outlined figure on the side away from the blow. A partner
 * under a HUD panel loses the tag; the edge markers put a beacon at the panel's edge instead.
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
    panels: readonly HudRect[],
    damage: HudDamage,
    compact: boolean,
    now: number
  ): void {
    for (const memory of this.memory.values()) {
      memory.seen = false;
    }
    ownHull.r = 0;
    const own = players.find((player) => player.id === localId)?.ship;
    if (own && !own.exploding) {
      project(ownHull, own.position);
      ownHull.r = own.r * worldScale * 1.1;
    }
    ctx.save();
    for (const player of players) {
      const ship = player.ship;
      if (player.botRole !== undefined) {
        // An AI worker is not crew: it wears only its name, in the worker green.
        if (!ship.exploding && ship.health > 0) {
          project(screen, ship.position);
          const top = screen.y + Math.max(ship.r * worldScale * 1.4, 14) + 2;
          if (
            screen.x > -80 &&
            screen.y > -80 &&
            screen.x < viewport.width + 80 &&
            screen.y < viewport.height + 80 &&
            !panelCovering(screen.x, screen.y, 16, panels)
          ) {
            this.nameplate(ctx, player.name, null, screen.x, top, WORKER_INK, compact);
          }
        }
        continue;
      }
      const ratio = Math.max(0, Math.min(1, ship.health / Math.max(1, ship.maxHealth)));
      const memory = this.remember(player.id, ship.health, now);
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
      const cull = ringR + 60;
      if (
        screen.x < -cull ||
        screen.y < -cull ||
        screen.x > viewport.width + cull ||
        screen.y > viewport.height + cull
      ) {
        continue;
      }
      // A partner at the screen's rim or under a panel wears an edge marker instead of the tag.
      if (
        !local &&
        (!inMarkerView(screen.x, screen.y, viewport) ||
          panelCovering(screen.x, screen.y, partnerTagReach(compact), panels))
      ) {
        continue;
      }
      const callsign = crewCallsigns.colorOf(player.id, player.color);
      const rescue = crew.find((member) => member.id === player.id)?.rescue ?? null;
      if (rescue) {
        this.rescueBeacon(ctx, screen.x, screen.y, rescue, compact, now);
        if (!local) {
          this.nameplate(
            ctx,
            player.name,
            rescue.revive === null ? `Rescue ${formatClock(rescue.seconds)}` : 'Reviving',
            screen.x,
            screen.y + (compact ? 34 : 40),
            RESCUE_INK,
            compact
          );
        }
        continue;
      }
      const shield = local
        ? Math.max(0, Math.min(1, player.serverSpawnProtectionTimer / SPAWN_SHIELD_FRAMES))
        : 0;
      if (shield > 0 || ship.blinkCount > 0) {
        this.bubble(ctx, screen.x, screen.y, ringR + 5, shield > 0 ? shield : 1, now);
      }
      const hitAge = now - memory.hitAt;
      const critical = ratio < HULL_CRITICAL;
      const blow = Math.min(1, memory.hitAmount / (Math.max(1, ship.maxHealth) * FULL_BLOW));
      const recent = hitAge >= 0 && hitAge < READOUT_MS && blow >= GRAZE;
      const showFigure = ratio < HULL_SOUND || recent;
      if (local) {
        damage.drawCrescent(ctx, screen, ringR, now);
      }
      if (local && !showFigure) {
        continue;
      }
      if (showFigure) {
        this.arc(
          ctx,
          screen.x,
          screen.y,
          ringR,
          ratio,
          // Right after a hit the whole arc burns red, on the ship that was hurt.
          hitAge >= 0 && hitAge < HIT_ARC_MS ? HUD_INK.danger : callsign,
          local,
          critical,
          compact,
          now
        );
      }
      if (hitAge >= 0 && hitAge < HIT_RING_MS) {
        this.hitRing(ctx, screen.x, screen.y, ringR, hitAge / HIT_RING_MS, blow);
      }
      if (hitAge >= 0 && hitAge < HIT_FIGURE_MS && memory.hitAmount >= 1) {
        // Your damage flies out on the side away from the blow, so it never sits on the rock.
        const bearing = local ? damage.hitBearing(now) : Number.NaN;
        const away = Number.isNaN(bearing) ? -Math.PI / 2 : bearing + Math.PI;
        // Thrown sideways it needs its own half width of room, or it would sit on the hull.
        const reach = ringR + 18 + Math.abs(Math.cos(away)) * (compact ? 16 : 22);
        this.hitFigure(
          ctx,
          screen.x + Math.cos(away) * reach,
          screen.y + Math.sin(away) * reach,
          memory.hitAmount,
          hitAge / HIT_FIGURE_MS,
          local,
          compact
        );
      }
      if (!local) {
        // A sound partner's name sits close under the hull; the plate moves clear of your own ship.
        const reach = (showFigure ? ringR : shipR * 1.15) + 4;
        this.crewNameplate(ctx, memory, player.name, reach, callsign, compact);
      }
    }
    ctx.restore();
    for (const [id, memory] of this.memory) {
      if (!memory.seen) {
        this.memory.delete(id);
      }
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
    const r = compact ? 21 : 25;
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
  private remember(id: string, health: number, now: number): TagMemory {
    let memory = this.memory.get(id);
    if (!memory) {
      memory = {
        health,
        hitAt: Number.NEGATIVE_INFINITY,
        hitAmount: 0,
        above: false,
        seen: true,
      };
      this.memory.set(id, memory);
      return memory;
    }
    memory.seen = true;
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
    const px = compact ? 11.5 : 12.5;
    const angle = -0.32 * Math.PI;
    const tx = x + Math.cos(angle) * (r + 6);
    const ty = y + Math.sin(angle) * (r + 6);
    const text = `${Math.round(ratio * 100)}%`;
    ctx.font = valueFont(px, 800);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 10, 0.8)';
    ctx.strokeText(text, tx, ty);
    ctx.fillStyle = ink;
    ctx.fillText(text, tx, ty);
  }

  private hitRing(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    t: number,
    blow: number
  ): void {
    const fade = 1 - t;
    ctx.save();
    ctx.globalAlpha *= 0.25 + 0.75 * blow;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r + 2 + 10 * t, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.9 * fade);
    ctx.lineWidth = 1 + 4 * blow * fade;
    ctx.stroke();
    // A white-hot flash on the ring itself for the first instant of the hit.
    if (t < 0.35) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 244, 240, ${(0.9 * (1 - t / 0.35)).toFixed(3)})`;
      ctx.lineWidth = 1 + 2 * blow;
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
    ctx.restore();
  }

  /** The damage taken, as a large outlined figure that pops and drifts out from the ship. */
  private hitFigure(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    amount: number,
    t: number,
    local: boolean,
    compact: boolean
  ): void {
    const pop = t < 0.12 ? 0.6 + (t / 0.12) * 0.7 : 1.3 - Math.min(0.3, (t - 0.12) * 0.9);
    const base = local ? (compact ? 24 : 30) : compact ? 16 : 18;
    const px = base * pop;
    const alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
    const text = `−${Math.round(amount)}`;
    const drift = 14 * t;
    ctx.globalAlpha = alpha;
    ctx.font = valueFont(px, 900);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // A white-hot outline over a dark keyline, then the red face: legible on orange rock and fire.
    ctx.lineWidth = Math.max(5, px * 0.3);
    ctx.strokeStyle = 'rgba(20, 0, 6, 0.9)';
    ctx.strokeText(text, x, y - drift);
    ctx.lineWidth = Math.max(2, px * 0.1);
    ctx.strokeStyle = 'rgba(255, 240, 240, 0.95)';
    ctx.strokeText(text, x, y - drift);
    ctx.fillStyle = '#FF3B5C';
    ctx.fillText(text, x, y - drift);
    ctx.globalAlpha = 1;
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

  /**
   * A partner's name under their ship at `screen`, or over it while your own hull is where the
   * name would go; with your hull on both sides it thins to a ghost.
   */
  private crewNameplate(
    ctx: CanvasRenderingContext2D,
    memory: TagMemory,
    name: string,
    reach: number,
    callsign: string,
    compact: boolean
  ): void {
    const height = NAME_PX[compact ? 'phone' : 'desktop'] + 8;
    const below = screen.y + reach;
    const above = screen.y - reach - height;
    const onHull = (top: number, margin: number): boolean => {
      const dx = Math.max(0, Math.abs(screen.x - ownHull.x) - (compact ? 40 : 48));
      const dy = Math.max(top - ownHull.y, ownHull.y - top - height, 0);
      return ownHull.r > 0 && Math.hypot(dx, dy) < ownHull.r + margin;
    };
    const belowTaken = onHull(below, memory.above ? NAME_RETURN_PX : 0);
    memory.above = belowTaken && !onHull(above, 0);
    ctx.globalAlpha = belowTaken && !memory.above ? 0.25 : 1;
    this.nameplate(ctx, name, null, screen.x, memory.above ? above : below, callsign, compact);
    ctx.globalAlpha = 1;
  }

  /** A partner's name on a dark plate under their hull, with a callsign tab at its left end. */
  private nameplate(
    ctx: CanvasRenderingContext2D,
    name: string,
    status: string | null,
    x: number,
    top: number,
    ink: string,
    compact: boolean
  ): void {
    const px = NAME_PX[compact ? 'phone' : 'desktop'];
    ctx.font = valueFont(px, 700);
    const nameWidth = Math.min(ctx.measureText(name).width, compact ? 110 : 150);
    const statusPx = px - 3;
    let statusWidth = 0;
    if (status !== null) {
      ctx.font = valueFont(statusPx, 700);
      statusWidth = ctx.measureText(status.toUpperCase()).width;
    }
    const width = Math.max(nameWidth, statusWidth) + 18;
    const height = px + 8 + (status === null ? 0 : statusPx + 3);
    const left = x - width / 2;
    ctx.beginPath();
    ctx.roundRect(left, top, width, height, 4);
    ctx.fillStyle = 'rgba(3, 8, 20, 0.8)';
    ctx.fill();
    ctx.strokeStyle = hexToRgba(ink, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.fillRect(left + 3, top + 4, 2.5, height - 8);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = valueFont(px, 700);
    ctx.fillText(name, x + 2, top + 4 + px / 2 + 0.5, nameWidth);
    if (status !== null) {
      ctx.font = valueFont(statusPx, 700);
      ctx.fillText(status.toUpperCase(), x + 2, top + px + 8 + statusPx / 2);
    }
  }

  reset(): void {
    this.memory.clear();
  }
}
