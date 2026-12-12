import { expect, test, vi } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { Laser } from '../../../src/entities/laser/Laser';
import { Player } from '../../../src/entities/player/Player';
import { advanceRemotePlayerShips } from '../../../src/entities/player/remoteLasers';

function makePlayer(type: 'local' | 'remote'): Player {
  return new Player({ id: type, name: type, type });
}

test('ticks lifecycle and lasers only for remote players', () => {
  const remote = makePlayer('remote');
  const local = makePlayer('local');

  const remoteLife = vi.spyOn(remote.ship, 'updateLifecycle');
  const remoteLasers = vi.spyOn(remote.ship, 'moveLasers');
  const localLife = vi.spyOn(local.ship, 'updateLifecycle');

  advanceRemotePlayerShips([remote, local], undefined);

  expect(remoteLife).toHaveBeenCalledOnce();
  expect(remoteLasers).toHaveBeenCalledTimes(1);
  expect(localLife).not.toHaveBeenCalled();
});

test("a remote player's laser travels instead of freezing at the muzzle", () => {
  const remote = makePlayer('remote');
  remote.ship.lasers.push(new Laser({ x: 0, y: 0 }, { x: 5, y: 0 }, 0, 0, false));

  advanceRemotePlayerShips([remote], undefined);

  expect(remote.ship.lasers.length).toBe(1);
  expect(remote.ship.lasers[0]?.position.x).toBeCloseTo(5, 5);
});

test('a hitch drains a remote explode window so the corpse does not freeze', () => {
  const remote = makePlayer('remote');
  remote.ship.takeDamage(100);
  expect(remote.ship.explodeTime).toBe(SHIP.EXPLODE_DURATION_FRAMES);

  for (let frame = 0; frame < SHIP.EXPLODE_DURATION_FRAMES; frame++) {
    advanceRemotePlayerShips([remote], undefined);
  }

  expect(remote.ship.explodeTime).toBe(0);
  expect(remote.ship.exploding).toBe(true);
});
