import { expect, test } from 'vitest';
import {
  closeGameOverlay,
  getOpenGameOverlay,
  openGameOverlay,
  subscribeGameOverlay,
} from '../../../src/runtime/overlayState';

test('replacing the tool picker with the map is one transition and a late picker close cannot dismiss it', () => {
  const transitions: string[] = [];
  const unsubscribe = subscribeGameOverlay((next, previous) => {
    expect(getOpenGameOverlay()).toBe(next);
    transitions.push(`${previous}->${next}`);
  });
  try {
    openGameOverlay('ship-tools');
    openGameOverlay('universe-map');
    closeGameOverlay('ship-tools');
    expect(getOpenGameOverlay()).toBe('universe-map');
    openGameOverlay('universe-map');
    expect(transitions).toEqual(['null->ship-tools', 'ship-tools->universe-map']);
    closeGameOverlay('universe-map');
    expect(getOpenGameOverlay()).toBeNull();
    unsubscribe();
    openGameOverlay('town-store');
    expect(transitions).toHaveLength(3);
  } finally {
    unsubscribe();
    const current = getOpenGameOverlay();
    if (current) {
      closeGameOverlay(current);
    }
  }
});
