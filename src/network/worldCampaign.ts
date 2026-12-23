import type { CampaignSnapshot } from '../../shared-types';
import { hearMeteors } from './meteorField';
import { worldFurnaces } from './worldExploration';

let active = false;
let campaign: CampaignSnapshot | undefined;
/** `tick` is the snapshot's: its meteors stood there then. */
export function setWorldCampaign(enabled = false, state?: CampaignSnapshot, tick = 0): void {
  active = enabled;
  campaign = enabled ? state : undefined;
  hearMeteors(campaign?.meteors ?? [], tick);
  worldFurnaces.replaceFrontier(campaign?.commissioned ?? []);
}
export function cooperativeActive(): boolean {
  return active;
}
export function getWorldCampaign(): CampaignSnapshot | undefined {
  return campaign;
}
