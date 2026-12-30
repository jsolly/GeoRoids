import type { Position } from '../../shared-types';
import { PlayerManager } from '../entities/player/PlayerManager';
import { blowForecast } from '../rendering/blowForecast';
import { ownLossWords } from '../rendering/hud/hud';
import { compassPoint, readCrewReadout } from '../rendering/hud/hudModel';
import { formatRange } from '../rendering/hud/hudStyle';
import { radarShown } from '../rendering/hud/minimap';
import { localHit } from '../rendering/localHit';

/** The canvas HUD's crash warning, crew roster and world event, in words, for the screen-reader readout. */
export interface HudReadoutView {
  /** The blow the HUD is calling, where from and what it would take: `Collision course from the south-west, 250 ore at risk`. */
  readonly incoming: string | null;
  /** What the last blow took, for as long as its figure stays up: `Lost 250 ore`; or the call after a lost ship. */
  readonly loss: string | null;
  /** The world event being counted down, such as `Meteor shower ends in 29s`. */
  readonly hazard: string | null;
  /** What the radar has marked, such as `Radar 500 m: 4 rocks, 3 on screen`. */
  readonly radar: string | null;
  /** Each crewmate nearest first, such as `Ash, pink, hull 93%, 600 m north-east`; or where one was just destroyed. */
  readonly crewmates: readonly string[];
}

const NO_READOUT: HudReadoutView = Object.freeze({
  incoming: null,
  loss: null,
  hazard: null,
  radar: null,
  crewmates: Object.freeze([]),
});

function readIncoming(ship: Position): string | null {
  const threat = blowForecast.next();
  if (threat === undefined) {
    return null;
  }
  const from = compassPoint(Math.atan2(threat.position.y - ship.y, threat.position.x - ship.x));
  const { ore, hull, downs } = threat.stakes;
  const risks = [
    ...(ore > 0 ? [`${Math.round(ore)} ore at risk`] : []),
    ...(downs ? ['it could down you'] : hull > 0 ? [`${Math.round(hull)} hull at risk`] : []),
  ];
  return `${threat.kind === 'meteor' ? 'Meteor incoming' : 'Collision course'} from the ${from}, ${risks.join(', ')}`;
}

/** Long enough for the ten-times-a-second sample to catch it and for a screen reader to start on it. */
const LOSS_MS = 2000;

function readLoss(now: number): string | null {
  const lost = [
    ...(now - localHit.oreAt < LOSS_MS && localHit.ore > 0
      ? [`${Math.round(localHit.ore)} ore`]
      : []),
    ...(now - localHit.hullAt < LOSS_MS && localHit.hull > 0
      ? [`${Math.round(localHit.hull)} hull`]
      : []),
  ];
  return lost.length > 0 ? `Lost ${lost.join(' and ')}` : null;
}

function readRadar(): string | null {
  const { range, rocks, onScreen } = radarShown();
  if (range === 0) {
    return null;
  }
  return `Radar ${formatRange(range)}: ${rocks} ${rocks === 1 ? 'rock' : 'rocks'}, ${onScreen} on screen`;
}

/**
 * Reads the readout from the same model the HUD paints. The presentation samples it at most ten
 * times a second and republishes only when a word changes, so the DOM never churns per frame.
 */
export function readHudReadout(): HudReadoutView {
  const manager = PlayerManager.getInstance();
  const pilot = manager.getLocalPlayer();
  if (!pilot) {
    return NO_READOUT;
  }
  const now = performance.now();
  const { hazard, crewmates } = readCrewReadout(
    pilot,
    manager.getNonLocalPlayers(),
    Date.now() + pilot.ship.furnaceClockOffsetMs,
    now
  );
  return Object.freeze({
    incoming: readIncoming(pilot.ship.position),
    loss: ownLossWords(now) ?? readLoss(now),
    hazard,
    radar: readRadar(),
    crewmates: Object.freeze(crewmates),
  });
}
