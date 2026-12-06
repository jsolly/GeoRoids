import { afterEach, describe, expect, test } from 'vitest';
import { Player } from '../../../src/entities/player/Player';
import { controlSources, resetControlSources } from '../../../src/input/controlSources';
import { keyDown, keyUp, reconcilePlayerInput } from '../../../src/input/keybindings';

function fly(p: Player, ticks: number): void {
  for (let tick = 0; tick < ticks; tick++) {
    reconcilePlayerInput(p);
    p.ship.update();
  }
}

function pilot(kitId: 'scout' | 'hauler' = 'scout'): Player {
  const p = new Player({ id: `pilot-${kitId}`, name: 'Pilot', type: 'local', kitId });
  p.ship.position = { x: 2000, y: 0 };
  p.ship.angle = 0;
  return p;
}

afterEach(() => {
  resetControlSources();
});

describe('auto-thrust flight', () => {
  test.each(['scout', 'hauler'] as const)('a %s cruises forward with no input held', (kitId) => {
    const p = pilot(kitId);
    fly(p, 30);
    expect(p.ship.thrusting).toBe(true);
    expect(p.ship.position.x).toBeGreaterThan(2000);
    expect(p.ship.velocity.x).toBeGreaterThan(0);
  });

  test('holding S brakes to rest and releasing it resumes cruise', () => {
    const p = pilot();
    fly(p, 30);
    keyDown(new KeyboardEvent('keydown', { code: 'KeyS' }), p);
    fly(p, 90);
    expect(p.ship.thrusting).toBe(false);
    expect(p.ship.velocity).toEqual({ x: 0, y: 0 });
    const parked = { ...p.ship.position };
    fly(p, 10);
    expect(p.ship.position).toEqual(parked);

    keyUp(new KeyboardEvent('keyup', { code: 'KeyS' }), p);
    fly(p, 10);
    expect(p.ship.thrusting).toBe(true);
    expect(p.ship.position.x).toBeGreaterThan(parked.x);
  });

  test('the held Brake button stops the ship the same way as S', () => {
    const p = pilot();
    fly(p, 30);
    controlSources.brakeHeld = true;
    fly(p, 90);
    expect(p.ship.velocity).toEqual({ x: 0, y: 0 });
    controlSources.brakeHeld = false;
    fly(p, 10);
    expect(p.ship.velocity.x).toBeGreaterThan(0);
  });

  test('turn keys steer while thrust carries on, and releasing them keeps the heading', () => {
    const p = pilot();
    keyDown(new KeyboardEvent('keydown', { code: 'KeyA' }), p);
    fly(p, 20);
    expect(p.ship.thrusting).toBe(true);
    const turned = p.ship.angle;
    expect(turned).toBeGreaterThan(0);
    keyUp(new KeyboardEvent('keyup', { code: 'KeyA' }), p);
    fly(p, 20);
    expect(p.ship.angle).toBe(turned);
    expect(p.ship.thrusting).toBe(true);
  });
});
