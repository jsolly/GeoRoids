import { SHIP } from '../../../shared/constants/gameplay';
import { COOPERATIVE } from '../../../shared/cooperativeRules';
import {
  cargoCapacity,
  RESOURCES,
  settlementProgress,
  settlementRecipe,
} from '../../../shared/economy';
import { CIVIC_LOTS } from '../../../shared/furnaces';
import { getShipKit } from '../../../shared/shipKits';
import type { AsteroidMaterial, HazardPhase, Position, ShipKitId } from '../../../shared-types';
import { GameStateManager } from '../../core/services/GameStateManager';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import { getWorldCampaign } from '../../network/worldCampaign';
import { getSettlement, worldFurnaces } from '../../network/worldExploration';
import { crewCallsigns } from '../crewCallsigns';
import { type CrewReturn, crewLosses, destroyed } from '../crewLosses';
import { HULL_CRITICAL } from '../localHit';
import { CREW_WORK_WORDS, type CrewWork, crewWork } from './crewWork';
import { formatClock, formatRange, HUD_INK } from './hudStyle';

/**
 * Everything the in-play HUD shows, read from the game once per frame. Painters draw only from
 * this model, so later pieces add a row here (a build order, a partner ping, a discovery marker
 * or a world event) and the HUD lays it out without new plumbing.
 */
/** The pair's shared goal. Today the settlement; crew outpost build orders take this slot. */
export interface HudObjective {
  title: string;
  next: string;
  progress: number;
  requirements: HudRequirement[];
}

export interface HudRequirement {
  kind: 'points' | (typeof RESOURCES)[number];
  have: number;
  need: number;
}

/**
 * A timed world event, shown on the line at the top of the screen. It is news, in amber: red is
 * kept for what is about to hurt the pilot reading it.
 */
export interface HudEvent {
  id: string;
  icon: 'meteors' | 'swarm';
  /** What it is in one word, and its clock. */
  name: string;
  clock: string;
  /** The whole of it in words, for the screen-reader readout. */
  text: string;
  /** Under way, not only on its way. */
  active: boolean;
  /** 0..1 of the event's window still left, for the draining countdown strip. */
  remaining: number | null;
}

/** What a downed pilot's beacon counts: the time left to reach them, and a revive under way. */
export interface HudRescue {
  seconds: number;
  /** 0..1 of the rescue window still left. */
  remaining: number;
  /** 0..1 of a crewmate's revive hold so far, or null while nobody is reviving them. */
  revive: number | null;
}

/** One crew row: the local pilot first, then partners nearest first. */
export interface HudCrewMember {
  id: string;
  name: string;
  color: string;
  you: boolean;
  /** 0..1 of the hull left, in the whole points every figure of it is written in. */
  health: number;
  /** The same as a whole percentage: the one number the roster, the tag and the edge marker print. */
  percent: number;
  kitId: ShipKitId;
  /** What they are busy with, or null while they only fly. */
  work: CrewWork | null;
  /** Out of hull but waiting for a crew rescue; never also `dead`. */
  downed: boolean;
  /** Out of the world until they respawn: no hull, no rescue and nowhere to fly to. */
  dead: boolean;
  /** Their ship was just destroyed: how long until they fly again, else null. */
  loss: CrewReturn | null;
  /** Dropped off the server a moment ago; the roster holds their row while they may be back. */
  gone: boolean;
  /** The rescue window while they are down, else null. */
  rescue: HudRescue | null;
  /** World distance from the local ship; 0 for the local row. */
  distance: number;
  /** Canvas bearing (0 = east, y down) from the local ship toward this pilot. */
  bearing: number;
}

/**
 * A point of interest the HUD keeps pointing at, at the screen edge when it is off-screen and on
 * the radar rim when it is beyond the radar. Partners today; pings and discoveries later.
 */
export interface HudMarker {
  id: string;
  /**
   * `fallen-partner` is the place a crewmate's ship was destroyed, not the crewmate.
   * `ping` (a find a partner flagged on the star chart) and `discovery` (a signal or derelict at
   * the scanner's edge) are the slots the exploring pieces fill; edge markers already draw either
   * as a chevron in the marker's color.
   */
  kind: 'partner' | 'downed-partner' | 'fallen-partner' | 'ping' | 'discovery';
  color: string;
  position: Position;
  /** Whose it is, so a mark at the screen's edge can carry its first letters. */
  name: string;
  /** 0..1 of a partner's hull left, and the same as the percentage every mark prints. */
  health: number;
  percent: number;
  /** What a partner is busy with, or null. */
  work: CrewWork | null;
  /** World radius of what stands there, such as a partner's hull. */
  radius: number;
  distance: number;
}

export interface HudPilot {
  kitId: ShipKitId;
  color: string;
  /** Whole points of hull, rounded up as the server counts them: every figure, bar and ring reads this. */
  health: number;
  maxHealth: number;
  /** 0..1 spawn shield still up, from the server's protection countdown; 0 when down. */
  shield: number;
  cargo: number;
  cargoCapacity: number;
  points: number;
  alive: boolean;
  /** Downed in a campaign world: the hull is out and only a crew rescue brings it back. */
  downed: boolean;
  tow: HudTow | null;
}

export interface HudTow {
  /** The towed rock's surveyed mineral, when the crew knows it. */
  material: AsteroidMaterial | null;
  /** World units the rock itself still has to cover to reach the intake. */
  distance: number;
  /** Canvas bearing from the ship to the furnace. */
  bearing: number;
  /** The ship is over the intake: only the rock behind it is still to come. */
  inZone: boolean;
}

export interface HudModel {
  pilot: HudPilot;
  objective: HudObjective;
  events: HudEvent[];
  crew: HudCrewMember[];
  markers: HudMarker[];
  toast: string | null;
}

/** Below this share every hull gauge turns amber, and below `HULL_CRITICAL` red. */
export const HULL_WORN = 0.55;

/** Below this share a partner is about to go down: the HUD calls for help in red, wherever it marks them. */
export const HULL_FAILING = 0.25;

/** A crewmate's hull: amber once it is worn, red once they are about to go down. */
export function crewHullInk(ratio: number, sound: string = HUD_INK.health): string {
  if (ratio < HULL_FAILING) {
    return HUD_INK.danger;
  }
  return ratio < HULL_WORN ? HUD_INK.warning : sound;
}

/** The pilot's own hull: red while critical, amber while worn, else `sound` (health green). */
export function hullInk(ratio: number, sound: string = HUD_INK.health): string {
  if (ratio < HULL_CRITICAL) {
    return HUD_INK.danger;
  }
  return ratio < HULL_WORN ? HUD_INK.warning : sound;
}

const SPAWN_SHIELD_FRAMES = SHIP.INVINCIBILITY_DURATION_FRAMES;

function hazardEvent(phase: HazardPhase | undefined, now: number): HudEvent | null {
  if (!phase || phase.phase === 'quiet') {
    return null;
  }
  const name = phase.kind === 'swarm' ? 'Spider swarm' : 'Meteor shower';
  const warning = phase.phase === 'warning';
  const target = warning ? phase.startsAt : phase.endsAt;
  const seconds = Math.max(0, Math.ceil((target - now) / 1000));
  const clock = seconds < 100 ? `${seconds}s` : formatClock(seconds);
  const span = warning ? 5 * 60_000 : phase.endsAt - phase.startsAt;
  return {
    id: `hazard:${phase.kind}:${phase.startsAt}`,
    icon: phase.kind === 'swarm' ? 'swarm' : 'meteors',
    name: phase.kind === 'swarm' ? 'Spiders' : 'Meteors',
    clock: warning ? `in ${clock}` : clock,
    text: `${name} ${warning ? 'in' : 'ends in'} ${clock}`,
    active: !warning,
    remaining: span > 0 ? Math.max(0, Math.min(1, (target - now) / span)) : null,
  };
}

/**
 * A furnace as a pilot names it on the HUD, in the world and on the map: a foundation's own name
 * ("East Furnace I"). Who built it stays in the build notice and the travel panel.
 */
export function furnaceShortName(id: string, name: string): string {
  const lot = CIVIC_LOTS.find((site) => site.id === id || name.endsWith(` ${site.name}`));
  return lot?.name ?? name;
}

function readPilot(player: Player, roids: readonly Roid[]): HudPilot {
  const ship = player.ship;
  const kit = getShipKit(ship.kitId);
  const towing = ship.harpoonTargetId !== null && ship.harpoonTargetId !== '';
  let tow: HudTow | null = null;
  if (towing) {
    const destination = worldFurnaces.nearest(ship.position);
    const rock = roids.find((roid) => roid.id === ship.harpoonTargetId);
    // The furnace takes the rock, not the ship that pulls it, so the range is the rock's.
    const { x, y } = rock?.position ?? ship.position;
    tow = {
      material: rock?.surveyedBy?.length ? (rock.material ?? null) : null,
      distance: Math.max(
        0,
        Math.hypot(destination.position.x - x, destination.position.y - y) - destination.radius
      ),
      bearing: Math.atan2(
        destination.position.y - ship.position.y,
        destination.position.x - ship.position.x
      ),
      inZone:
        Math.hypot(
          destination.position.x - ship.position.x,
          destination.position.y - ship.position.y
        ) <=
        destination.radius + ship.r,
    };
  }
  return {
    kitId: kit.id,
    color: player.color,
    health: Math.ceil(Math.max(0, ship.health)),
    maxHealth: Math.max(1, ship.maxHealth),
    shield: Math.max(0, Math.min(1, player.serverSpawnProtectionTimer / SPAWN_SHIELD_FRAMES)),
    cargo: Math.max(0, player.cargo),
    cargoCapacity: cargoCapacity(kit.id),
    points: Math.max(0, player.score),
    alive: !ship.exploding && ship.health > 0,
    downed: Boolean(ship.downedUntil),
    tow,
  };
}

/** The crew's build order: one goal of it on the HUD, all of it on the universe map. */
export function readObjective(): HudObjective {
  const settlement = getSettlement();
  const recipe = settlementRecipe(settlement.level);
  return {
    title: `Settlement ${settlement.level}`,
    next: `${settlement.level + 1}`,
    progress: settlementProgress(settlement),
    requirements: [
      { kind: 'points', have: settlement.points, need: recipe.points },
      ...RESOURCES.map((ore) => ({
        kind: ore,
        have: settlement.resources[ore],
        need: recipe.resources[ore],
      })),
    ],
  };
}

function readRescue(pilot: Player, players: readonly Player[], now: number): HudRescue | null {
  const until = pilot.ship.downedUntil;
  if (until === null || until === 0) {
    return null;
  }
  const left = Math.max(0, until - now);
  const medic = players.find((other) => other.ship.rescue?.targetId === pilot.id)?.ship.rescue;
  return {
    seconds: Math.ceil(left / 1000),
    remaining: Math.min(1, left / COOPERATIVE.downedMs),
    revive: medic
      ? Math.max(0, Math.min(1, 1 - (medic.completesAt - now) / COOPERATIVE.reviveMs))
      : null,
  };
}

/** How far a crewmate is, in world units: the one figure the roster and the rescue panel print. */
export function crewDistance(local: Player, mate: Player): number {
  const { x, y } = local.ship.position;
  return Math.hypot(mate.ship.position.x - x, mate.ship.position.y - y);
}

function readCrew(
  local: Player,
  players: readonly Player[],
  now: number,
  frameNow: number
): HudCrewMember[] {
  const origin = local.ship.position;
  const rows: HudCrewMember[] = [];
  for (const player of players) {
    if (player.botRole !== undefined) {
      continue;
    }
    const you = player.id === local.id;
    const dx = player.ship.position.x - origin.x;
    const dy = player.ship.position.y - origin.y;
    const rescue = readRescue(player, players, now);
    const maxHealth = Math.max(1, player.ship.maxHealth);
    const points = Math.min(maxHealth, Math.ceil(Math.max(0, player.ship.health)));
    const health = points / maxHealth;
    rows.push({
      id: player.id,
      name: player.name,
      color: crewCallsigns.colorOf(player.id, player.color),
      you,
      health,
      percent: points > 0 ? Math.max(1, Math.round((points * 100) / maxHealth)) : 0,
      kitId: player.ship.kitId,
      work: crewWork(player, rescue !== null || health < HULL_FAILING, frameNow),
      downed: rescue !== null,
      dead: destroyed(player),
      loss: you ? null : crewLosses.wait(player.id, frameNow),
      gone: false,
      rescue,
      distance: crewDistance(local, player),
      bearing: you ? 0 : Math.atan2(dy, dx),
    });
  }
  // You first, then partners nearest first; ties keep a stable order by id.
  return rows.sort(
    (a, b) => Number(b.you) - Number(a.you) || a.distance - b.distance || a.id.localeCompare(b.id)
  );
}

function readMarkers(
  local: Player,
  crew: readonly HudCrewMember[],
  players: readonly Player[],
  radarRange: number
): HudMarker[] {
  const markers: HudMarker[] = [];
  for (const member of crew) {
    const player = players.find((candidate) => candidate.id === member.id);
    // Until a destroyed partner flies again, the place they fell is their one mark.
    if (member.you || member.dead || member.loss !== null || !player) {
      continue;
    }
    markers.push({
      id: member.id,
      kind: member.downed ? 'downed-partner' : 'partner',
      color: member.color,
      position: player.ship.position,
      name: member.name,
      health: member.health,
      percent: member.percent,
      work: member.work,
      radius: player.ship.r,
      distance: member.distance,
    });
  }
  for (const { id, name, position } of crewLosses.marks()) {
    const distance = Math.hypot(
      position.x - local.ship.position.x,
      position.y - local.ship.position.y
    );
    if (distance > radarRange) {
      // Too far to matter now: a wreck is worth a mark only where the pilot could reach it.
      continue;
    }
    markers.push({
      id: `fallen:${id}`,
      kind: 'fallen-partner',
      color: crewCallsigns.colorOf(id, HUD_INK.teammate),
      position,
      name,
      health: 0,
      percent: 0,
      work: null,
      radius: 0,
      distance,
    });
  }
  return markers;
}

/**
 * Builds the HUD model for one frame. `now` is the server-aligned wall clock in milliseconds and
 * `frameNow` the page's own frame time, which what the HUD itself saw happen is timed by.
 */
export function readHudModel(
  local: Player,
  players: readonly Player[],
  roids: readonly Roid[],
  now: number,
  frameNow: number,
  /** How far the radar shows, in world units. */
  radarRange: number
): HudModel {
  const pilot = readPilot(local, roids);
  const crew = readCrew(local, players, now, frameNow);
  const markers = readMarkers(local, crew, players, radarRange);

  const events: HudEvent[] = [];
  const hazard = hazardEvent(getWorldCampaign()?.hazard, now);
  if (hazard) {
    events.push(hazard);
  }
  events.sort((a, b) => Number(b.active) - Number(a.active));

  const messages = GameStateManager.getInstance();
  return {
    pilot,
    objective: readObjective(),
    events,
    crew,
    markers,
    toast: messages.hasPickupMessage() ? messages.getPickupMessage() : null,
  };
}

const COMPASS = [
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
  'north',
  'north-east',
] as const;

/** The compass point of a canvas bearing (0 = east, y grows south). */
export function compassPoint(bearing: number) {
  const step = Math.round(bearing / (Math.PI / 4));
  return COMPASS[((step % 8) + 8) % 8] ?? 'east';
}

function rangeAndPoint(from: Position, to: Position): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return `${formatRange(Math.hypot(dx, dy))} ${compassPoint(Math.atan2(dy, dx))}`;
}

/**
 * The HUD's crew roster and world event as words, for the screen-reader readout beside the canvas:
 * each partner nearest first with their callsign color, hull, range and compass point, and the
 * world event counting down.
 */
export function readCrewReadout(
  local: Player,
  players: readonly Player[],
  now: number,
  frameNow: number
): { hazard: string | null; crewmates: string[] } {
  crewCallsigns.update(local.id, [local, ...players]);
  const crewmates: string[] = [];
  for (const member of readCrew(local, [local, ...players], now, frameNow)) {
    if (member.you) {
      continue;
    }
    const color = crewCallsigns.nameOf(member.id);
    const worn = color === null ? '' : `${color}, `;
    const fell = crewLosses.placeOf(member.id);
    const where = fell === undefined ? '' : rangeAndPoint(local.ship.position, fell);
    if (member.loss !== null) {
      // Where they fell is what the crew can act on: they have no ship yet.
      crewmates.push(`${member.name}, ${worn}destroyed ${where}, back in ${member.loss.seconds}s`);
      continue;
    }
    const state = member.dead
      ? 'respawning'
      : member.downed
        ? 'needs rescue'
        : `hull ${member.percent}%`;
    const busy = member.work === null || member.downed ? '' : `, ${CREW_WORK_WORDS[member.work]}`;
    // They are back before a voice has said they were gone, so it is told as long as the place is marked.
    const lost = where !== '' ? `, just destroyed ${where}` : '';
    crewmates.push(
      `${member.name}, ${worn}${state}${busy}, ${formatRange(member.distance)} ${compassPoint(member.bearing)}${lost}`
    );
  }
  return {
    hazard: hazardEvent(getWorldCampaign()?.hazard, now)?.text ?? null,
    crewmates,
  };
}
