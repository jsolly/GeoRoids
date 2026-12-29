import { SHIP } from '../../../shared/constants/gameplay';
import type { Position } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import { hexToRgba } from '../../utils/colorUtils';
import { crewCallsigns } from '../crewCallsigns';
import { HULL_CRITICAL, localHit } from '../localHit';
import { HULL_RING_REACH, HullRings } from './contourRings';
import { coverTouches, partnerHidden } from './edgeMarkers';
import type { HudDamage } from './hudDamage';
import { aroundSpots, type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
import { crewHullInk, HULL_FAILING, type HudCrewMember, type HudRescue, hullInk } from './hudModel';
import { drawHullPlate, HUD_INK, type HudCover, RESCUE_INK } from './hudStyle';
import { LOSS_FIGURE_MS } from './lossFigure';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The arc runs over the top of the ship from lower left to lower right, leaving room for the name. */
const ARC_START = Math.PI * 0.8;
const ARC_SPAN = Math.PI * 1.4;
/** A hit rings the ship this long, and its arc burns red for `HIT_ARC_MS`. */
const HIT_ARC_MS = 800;
const HIT_RING_MS = 380;
/** A blow that takes this share of the hull is a heavy one: the full figure, ring and sparks. */
const HEAVY_HIT = 0.25;
/** Hits closer together than this add into one figure instead of overprinting. */
const HIT_MERGE_MS = 420;
/** A hull's arc stays up this long after a hit, then hides while the hull is sound. */
const READOUT_MS = 1600;
/** After that a hurt hull keeps this much of its arc, thin and quiet, so the ship inside it stays the brighter mark. */
const ARC_REST = 0.45;
/** A hull at or above this share is sound: no ring on any ship. */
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

/** The plate under your own ship while its hull is critical. */
const OWN_PLATE = {
  desktop: { px: 22, height: 23 },
  phone: { px: 18, height: 19 },
} as const;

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
 * color, and a hull arc once they are hurt (how much is left, as a number, is in the roster). A name
 * sits clear of its ship's exhaust and line of fire and fades while they fly at your side. Your own
 * ship wears a slim arc only while it is hurt; once your hull is critical broken rings of contour line
 * close round it (`contourRings.ts`), as many pieces as there is hull, with what is left on a red plate
 * set into them, as the pilot panel has it, so you can read it without looking away from the ship. A partner about to go down has their arc and their name beat red, with
 * the hull they have left. A spawn shield shows as a bubble. Your own hit, on the hull or
 * the hold, rings the ship red and points a crescent at what hit you (what it took is `drawLosses`);
 * a partner's only blinks their ring in their own color, and for the beat your own blow lasts the
 * partners' rings go out, so in a crowd the ringed ship is yours. A partner out of sight, past the edge or under a HUD panel, loses the tag; the edge markers put a
 * beacon there instead.
 */
export class ShipTags {
  private readonly memory = new Map<string, TagMemory>();
  private readonly rings = new HullRings();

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
    /** 0..1 how much the pilot has just been hit: partners' rings go out meanwhile. */
    hush: number,
    /** Off with the Motion switch or the system's reduced motion: your hull's rings stand still. */
    moves: boolean,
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
              Math.max(hull * 1.4, 14) + 2,
              WORKER_INK,
              compact
            );
          }
        }
        continue;
      }
      const ratio = Math.min(1, Math.ceil(Math.max(0, ship.health)) / Math.max(1, ship.maxHealth));
      const memory = this.remember(player.id, ship.health, ship.maxHealth, now);
      if (ship.exploding || (ship.health <= 0 && ship.downedUntil === null)) {
        continue;
      }
      project(screen, ship.position);
      const local = player.id === localId;
      const shipR = ship.r * worldScale;
      // Every ring hugs its own hull, so two ships in formation never share one knot of arcs.
      const ringR = Math.max(shipR * (local ? 1.35 : 1.42), compact ? 17 : 20);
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
        hush,
        moves,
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

  /** One crew ship's ring, hit and name; the ship's screen point is in `screen`. */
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
    hush: number,
    moves: boolean,
    compact: boolean,
    now: number
  ): void {
    const ship = player.ship;
    const callsign = crewCallsigns.colorOf(player.id, player.color);
    const member = crew.find((each) => each.id === player.id);
    const rescue = member?.rescue ?? null;
    if (rescue) {
      if (local) {
        this.rings.reset();
      }
      const across = (compact ? RESCUE_R.phone : RESCUE_R.desktop) * 2 + 6;
      labels.reserve(screen.x, screen.y, across, across);
      // With two hulls down at once, yours is the teal one that says so.
      const ink = local ? HUD_INK.local : RESCUE_INK;
      this.rescueBeacon(ctx, screen.x, screen.y, rescue, ink, compact, now);
      const name = local ? 'YOU' : player.name;
      this.nameplate(ctx, labels, player.id, name, compact ? 34 : 40, ink, compact, 1, true);
      return;
    }
    const shield = local
      ? Math.max(0, Math.min(1, player.serverSpawnProtectionTimer / SPAWN_SHIELD_FRAMES))
      : 0;
    if (shield > 0 || ship.blinkCount > 0) {
      this.bubble(ctx, screen.x, screen.y, ringR + 5, shield > 0 ? shield : 1, now);
    }
    labels.reserve(screen.x, screen.y, shipR * 2, shipR * 2);
    const hitAge = now - (local ? Math.min(localHit.hullAt, localHit.at()) : memory.hitAt);
    const hitAmount = local ? localHit.hull : memory.hitAmount;
    const force = Math.min(1, hitAmount / memory.maxHealth / HEAVY_HIT);
    const critical = ratio < (local ? HULL_CRITICAL : HULL_FAILING);
    const recent = hitAge >= 0 && hitAge < READOUT_MS;
    const showArc = ratio < HULL_SOUND || recent;
    if (local) {
      damage.drawCrescent(ctx, screen, ringR, now);
      const blowAge = now - localHit.at();
      if (blowAge >= 0 && blowAge < HIT_RING_MS) {
        this.hitRing(
          ctx,
          screen.x,
          screen.y,
          ringR,
          blowAge / HIT_RING_MS,
          damage.blow(),
          HUD_INK.danger
        );
      }
    } else if (hush <= 0 && hitAge >= 0 && hitAge < HIT_RING_MS) {
      this.hitRing(ctx, screen.x, screen.y, ringR, hitAge / HIT_RING_MS, force * 0.38, callsign);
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
        critical ? `${player.name} ${member?.percent ?? Math.round(ratio * 100)}%` : player.name,
        (showArc ? ringR : shipR * 1.2) + 4,
        critical ? HUD_INK.danger : callsign,
        compact,
        // A hurt partner's name never fades.
        showArc ? 1 : CLOSE.faint + (1 - CLOSE.faint) * clear,
        critical
      );
    }
    if (local) {
      this.rings.draw(ctx, screen.x, screen.y, ringR, ratio, compact, moves, now);
      if (critical) {
        this.ownPlate(ctx, labels, Math.ceil(ship.health), ringR * HULL_RING_REACH, compact, now);
        return;
      }
    }
    if (!showArc || (!local && hush >= 1)) {
      return;
    }
    ctx.globalAlpha = local ? 1 : 1 - hush;
    this.arc(
      ctx,
      screen.x,
      screen.y,
      ringR,
      ratio,
      // Right after a hit your own arc burns red, and longer for a heavier blow.
      local && hitAge >= 0 && hitAge < HIT_ARC_MS * (0.25 + 0.75 * force)
        ? HUD_INK.danger
        : callsign,
      local,
      critical,
      compact,
      critical || recent,
      now
    );
  }

  /** What is left of your own critical hull, set into the outermost ring as a map sets a height. */
  private ownPlate(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    health: number,
    reach: number,
    compact: boolean,
    now: number
  ): void {
    if (now - localHit.at() < LOSS_FIGURE_MS) {
      // Once what the blow took has been said.
      return;
    }
    const { px, height } = OWN_PLATE[compact ? 'phone' : 'desktop'];
    const cy = screen.y + reach;
    drawHullPlate(ctx, screen.x, cy, px * 1.9, height, String(health), px);
    labels.reserve(screen.x, cy, px * 1.9 + 4, height + 4);
    labels.count(screen.x, cy, px * 1.9, height);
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
    waiting: string,
    compact: boolean,
    now: number
  ): void {
    const r = compact ? RESCUE_R.phone : RESCUE_R.desktop;
    const reviving = rescue.revive !== null;
    const ink = reviving ? HUD_INK.health : waiting;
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
    loud: boolean,
    now: number
  ): void {
    ctx.save();
    ctx.globalAlpha *= loud ? 1 : ARC_REST;
    const ink = (local ? hullInk : crewHullInk)(ratio, callsign);
    // Critical is the state least allowed to vanish: it dims to 60% and comes back.
    const pulse = critical ? 0.8 + 0.2 * Math.sin(now / 150) : 1;
    const slim = compact ? 2 : 2.5;
    const width = local ? slim : compact ? 3 : 3.5;
    ctx.lineCap = 'round';
    // A dark under-stroke keeps the arc legible over bright rocks, flames and bloom.
    ctx.beginPath();
    ctx.arc(x, y, r, ARC_START, ARC_START + ARC_SPAN);
    ctx.strokeStyle = 'rgba(0, 0, 10, 0.55)';
    ctx.lineWidth = width + 2;
    ctx.stroke();
    ctx.strokeStyle = hexToRgba(callsign, local ? 0.18 : 0.24);
    ctx.lineWidth = width;
    ctx.stroke();
    if (ratio > 0) {
      ctx.beginPath();
      ctx.arc(x, y, r, ARC_START, ARC_START + ARC_SPAN * ratio);
      ctx.strokeStyle = hexToRgba(ink, pulse);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** One thin ring that swells with `force`, 0..1: the lit hull itself shows how hard the blow was. */
  private hitRing(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    t: number,
    force: number,
    ink: string
  ) {
    const fade = 1 - t;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r + 2 + 12 * t * force, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(ink, 0.5 * fade);
    ctx.lineWidth = 1 + 2 * fade * force;
    ctx.stroke();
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
    reach: number,
    ink: string,
    compact: boolean,
    alpha = 1,
    /** A partner in trouble, whose name never steps back for a blow on you. */
    urgent = false
  ): void {
    const px = compact ? 13 : 14;
    const plate = plateLabel(ctx, [{ text: name, px, ink }], ink);
    labels.request({
      id: `name:${id}`,
      rank: urgent ? LABEL_RANK.crewInNeed : LABEL_RANK.crewName,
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
    this.rings.reset();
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
