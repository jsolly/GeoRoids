import { LocalCorrection } from '../../src/network/prediction/localCorrection';
import { MotionDiagnostics } from '../../src/network/prediction/motionDiagnostics';
import { NetClock } from '../../src/network/prediction/netClock';
import { PlayerMotionReconciliation } from '../../src/network/services/PlayerMotionReconciliation';

/** A browser's local-motion reconciliation with its own clock, offset and counters. */
export function localMotionReconciliation(): PlayerMotionReconciliation {
  return new PlayerMotionReconciliation(
    new NetClock(),
    new LocalCorrection(),
    new MotionDiagnostics()
  );
}
