import { SHIP } from '../../../shared/constants/gameplay';
import type { Position } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import { hexToRgba } from '../../utils/colorUtils';
import { crewCallsigns } from '../crewCallsigns';
import { HULL_CRITICAL } from './hudModel';
import { HUD_INK, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** Below this share the hull arc turns amber, and below `HULL_CRITICAL` red. */
const HULL_WORN = 0.55;
/** The arc runs over the top of the ship from lower left to lower right, leaving room for the name. */
const ARC_START = Math.PI * 0.8;
const ARC_SPAN = Math.PI * 1.4;
/** A hit rings the ship this long, its arc burns red for `HIT_ARC_MS`, and its red figure rises for longer. */
const HIT_ARC_MS = 900;
const HIT_RING_MS = 650;
const HIT_FIGURE_MS = 1400;
/** Hits closer together than this add into one figure instead of overprinting. */
const HIT_MERGE_MS = 420;
/** Your own hull reading stays up this long after a hit, then hides while the hull is sound. */
const LOCAL_READOUT_MS = 2600;
const RESCUE_INK = '#FFBD69';
/** The AI worker's hull green (`CREW_LOOK.worker`). */
const WORKER_INK = '#65D6A4';
const SPAWN_SHIELD_FRAMES = SHIP.INVINCIBILITY_DURATION_FRAMES;

interface TagMemory {
  health: number;
  hitAt: number;
  hitAmount: number;
  seen: boolean;
}

const screen = { x: 0, y: 0 };

function hullInk(ratio: number, callsign: string): string {
  if (ratio < HULL_CRITICAL) {
    return HUD_INK.danger;
  }
  return ratio < HULL_WORN ? HUD_INK.warning : callsign;
}

/**
 * Crew status at the point of action: every pilot's ship wears a hull arc in their callsign color
 * with a percentage beside it, partners carry a bright nameplate under the hull, a spawn shield
 * shows as a bubble, and a hit rings the ship red and throws the damage up as a red figure. The
 * tags paint above the HUD panels, so a partner flying under the build order keeps their name.
 */
export class ShipTags {
  private readonly memory = new Map<string, TagMemory>();

  draw(
    ctx: CanvasRenderingContext2D,
    players: readonly Player[],
    localId: string,
    project: WorldToScreen,
    /** HUD units per world unit. */
    worldScale: number,
    viewport: { width: number; height: number },
    compact: boolean,
    now: number
  ): void {
    for (const memory of this.memory.values()) {
      memory.seen = false;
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
            screen.y < viewport.height + 80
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
      const shipR = ship.r * worldScale;
      const ringR = Math.max(shipR * 1.7, compact ? 21 : 26);
      const cull = ringR + 60;
      if (
        screen.x < -cull ||
        screen.y < -cull ||
        screen.x > viewport.width + cull ||
        screen.y > viewport.height + cull
      ) {
        continue;
      }
      const local = player.id === localId;
      const callsign = crewCallsigns.colorOf(player.id, player.color);
      const downed = ship.downedUntil !== null;
      if (downed) {
        this.nameplate(
          ctx,
          player.name,
          'needs rescue',
          screen.x,
          screen.y + ringR + 4,
          RESCUE_INK,
          compact
        );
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
      const showFigure = !local || critical || ratio < HULL_WORN || hitAge < LOCAL_READOUT_MS;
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
        showFigure,
        compact,
        now
      );
      if (hitAge >= 0 && hitAge < HIT_RING_MS) {
        this.hitRing(ctx, screen.x, screen.y, ringR, hitAge / HIT_RING_MS);
      }
      if (hitAge >= 0 && hitAge < HIT_FIGURE_MS && memory.hitAmount >= 1) {
        this.hitFigure(
          ctx,
          screen.x,
          screen.y - ringR,
          memory.hitAmount,
          hitAge / HIT_FIGURE_MS,
          compact
        );
      }
      if (!local) {
        this.nameplate(ctx, player.name, null, screen.x, screen.y + ringR + 4, callsign, compact);
      }
    }
    ctx.restore();
    for (const [id, memory] of this.memory) {
      if (!memory.seen) {
        this.memory.delete(id);
      }
    }
  }

  /** The pilot's last hull reading; a drop starts (or adds to) the hit ring and red figure. */
  private remember(id: string, health: number, now: number): TagMemory {
    let memory = this.memory.get(id);
    if (!memory) {
      memory = {
        health,
        hitAt: Number.NEGATIVE_INFINITY,
        hitAmount: 0,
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
    showFigure: boolean,
    compact: boolean,
    now: number
  ): void {
    const ink = hullInk(ratio, callsign);
    const pulse = critical ? 0.55 + 0.45 * Math.sin(now / 120) : 1;
    const width = compact ? 3 : 3.5;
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
    if (!showFigure) {
      return;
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

  private hitRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, t: number) {
    const fade = 1 - t;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r + 2 + 10 * t, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.9 * fade);
    ctx.lineWidth = 1 + 4 * fade;
    ctx.stroke();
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

  private hitFigure(
    ctx: CanvasRenderingContext2D,
    x: number,
    top: number,
    amount: number,
    t: number,
    compact: boolean
  ): void {
    const pop = t < 0.15 ? 0.7 + (t / 0.15) * 0.5 : 1.2 - Math.min(0.2, (t - 0.15) * 0.6);
    const px = (compact ? 15 : 17) * pop;
    const alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    const text = `−${Math.round(amount)}`;
    ctx.globalAlpha = alpha;
    ctx.font = valueFont(px, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(20, 0, 6, 0.85)';
    const y = top - 6 - 22 * t;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = '#FF6B81';
    ctx.fillText(text, x, y);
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
    const px = compact ? 13 : 14;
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
