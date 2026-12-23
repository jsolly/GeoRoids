import { PlayerManager } from '../entities/player/PlayerManager';
import { readCrewReadout } from '../rendering/hud/hudModel';

/** The canvas HUD's crew roster and event line, in words, for the screen-reader readout. */
export interface HudReadoutView {
  /** The world event the event line counts down, such as `Meteor shower ends in 29s`. */
  readonly hazard: string | null;
  /** Each crewmate nearest first, such as `Ash, pink, hull 93%, 600 m north-east`. */
  readonly crewmates: readonly string[];
}

const NO_READOUT: HudReadoutView = Object.freeze({ hazard: null, crewmates: Object.freeze([]) });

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
  const { hazard, crewmates } = readCrewReadout(
    pilot,
    manager.getNonLocalPlayers(),
    Date.now() + pilot.ship.furnaceClockOffsetMs
  );
  return Object.freeze({ hazard, crewmates: Object.freeze(crewmates) });
}
