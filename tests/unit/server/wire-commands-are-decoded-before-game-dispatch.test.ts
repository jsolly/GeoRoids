/* @vitest-environment node */

import { expect, test } from 'vitest';
import { decodeClientCommand } from '../../../server/communication/clientCommandDecoder';
import {
  ASTEROID_INTERACTIONS_CAPABILITY,
  SNAPSHOT_VERSION,
} from '../../../shared/snapshotProtocol';
import { STORE_OFFERS } from '../../../shared/townStore';
import type { ClientWireMessage } from '../../../shared-types';

/** One frame per client wire type; adding a type without a fixture is a compile error. */
const clientFrames: { [K in ClientWireMessage['type']]: Extract<ClientWireMessage, { type: K }> } =
  {
    join: {
      type: 'join',
      id: 'pilot',
      data: {
        name: 'Pilot',
        position: { x: 0, y: 0 },
        kitId: 'scout',
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: ASTEROID_INTERACTIONS_CAPABILITY,
        explorationVersion: 1,
        clientReleaseId: 'a'.repeat(40),
        resumeToken: 'b'.repeat(64),
        pageSession: 'c'.repeat(32),
        takeover: true,
      },
    },
    update: {
      type: 'update',
      data: {
        id: 'pilot',
        position: { x: 0, y: 0 },
        velocity: { x: 0, y: 0 },
        angle: 0,
        thrusting: false,
      },
    },
    shoot: {
      type: 'shoot',
      id: 'pilot',
      data: { laserStart: { x: 0, y: 0 }, laserDirection: { x: 1, y: 0 }, requestId: 'shot-1' },
    },
    snapshotAck: { type: 'snapshotAck', data: { sequence: 1 } },
    snapshotResync: { type: 'snapshotResync', data: {} },
    leave: { type: 'leave', data: {} },
    crewAction: { type: 'crewAction', id: 'pilot', data: { kind: 'release' } },
    chargeWeapon: { type: 'chargeWeapon', id: 'pilot', data: { action: 'start' } },

    useAbility: { type: 'useAbility', id: 'pilot', data: {} },
    setHaulerUtility: { type: 'setHaulerUtility', id: 'pilot', data: { utilityId: 'tow_cable' } },
    setScoutUtility: { type: 'setScoutUtility', id: 'pilot', data: { utilityId: 'mineral_scan' } },
    buyStoreItem: {
      type: 'buyStoreItem',
      id: 'pilot',
      data: { offerId: STORE_OFFERS[0].id },
    },
    travelFurnace: { type: 'travelFurnace', id: 'pilot', data: { destinationId: 'hearth' } },
    ping: { type: 'ping', probeId: 1 },
  };

test('every frame the gameplay client sends decodes to the matching server command', () => {
  for (const [type, frame] of Object.entries(clientFrames)) {
    const decoded = decodeClientCommand(frame);
    expect(decoded.ok ? decoded.command.type : decoded).toBe(type);
  }
});

test('crew actions reject retired signals, malformed rescue targets and unknown actions', () => {
  for (const data of [
    { kind: 'signal', signal: 'help', position: { x: 1200, y: -800 } },
    { kind: 'revive', targetId: '' },
    { kind: 'revive', targetId: 'x'.repeat(129) },
    { kind: 'activate-project' },
  ]) {
    expect(decodeClientCommand({ type: 'crewAction', id: 'pilot', data })).toEqual({
      ok: false,
      messageType: 'crewAction',
      error: data.kind === 'revive' ? 'Invalid rescue target' : 'Invalid crew action',
    });
  }
  expect(
    decodeClientCommand({
      type: 'crewAction',
      id: 'pilot',
      data: { kind: 'revive', targetId: 'friend' },
    })
  ).toEqual({
    ok: true,
    command: { type: 'crewAction', id: 'pilot', action: { kind: 'revive', targetId: 'friend' } },
  });
});

test('applied-world acknowledgments require a positive safe sequence at the wire boundary', () => {
  expect(decodeClientCommand({ type: 'snapshotAck', data: { sequence: 7 } })).toEqual({
    ok: true,
    command: { type: 'snapshotAck', sequence: 7 },
  });
  for (const sequence of [
    undefined,
    null,
    0,
    -1,
    1.5,
    '7',
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    expect(decodeClientCommand({ type: 'snapshotAck', data: { sequence } })).toEqual({
      ok: false,
      messageType: 'snapshotAck',
      error: 'Invalid applied snapshot acknowledgment',
    });
  }
});

test('legacy top-level fields override nested command fields once', () => {
  expect(
    decodeClientCommand({
      type: 'shoot',
      id: 'top-level-pilot',
      laserStart: { x: 10, y: 20 },
      laserDirection: { x: 3, y: 4 },
      requestId: 'top-level-shot',
      data: {
        id: 'nested-pilot',
        laserStart: { x: 100, y: 200 },
        laserDirection: { x: 30, y: 40 },
        requestId: 'nested-shot',
      },
    })
  ).toEqual({
    ok: true,
    command: {
      type: 'shoot',
      id: 'top-level-pilot',
      laserStart: { x: 10, y: 20 },
      laserDirection: { x: 3, y: 4 },
      requestId: 'top-level-shot',
    },
  });
});

test('shoot request IDs remain optional while malformed correlation values stop at the wire boundary', () => {
  expect(
    decodeClientCommand({
      type: 'shoot',
      id: 'pilot',
      data: {
        laserStart: { x: 10, y: 20 },
        laserDirection: { x: 3, y: 4 },
        requestId: 'shot_01-abc',
      },
    })
  ).toEqual({
    ok: true,
    command: {
      type: 'shoot',
      id: 'pilot',
      laserStart: { x: 10, y: 20 },
      laserDirection: { x: 3, y: 4 },
      requestId: 'shot_01-abc',
    },
  });

  expect(
    decodeClientCommand({
      type: 'shoot',
      id: 'pilot',
      data: { laserStart: { x: 10, y: 20 }, laserDirection: { x: 3, y: 4 } },
    })
  ).toEqual({
    ok: true,
    command: {
      type: 'shoot',
      id: 'pilot',
      laserStart: { x: 10, y: 20 },
      laserDirection: { x: 3, y: 4 },
    },
  });

  for (const requestId of ['', 'a'.repeat(65), 'shot.id', 'shot id', 7, null]) {
    expect(
      decodeClientCommand({
        type: 'shoot',
        id: 'pilot',
        data: {
          laserStart: { x: 10, y: 20 },
          laserDirection: { x: 3, y: 4 },
          requestId,
        },
      })
    ).toEqual({
      ok: false,
      messageType: 'shoot',
      error: 'Invalid shoot request ID',
    });
  }
});

test('nested joins keep finite positions once the required capabilities are offered', () => {
  expect(
    decodeClientCommand({
      type: 'join',
      data: {
        id: 'pilot',
        name: 'Pilot',
        position: { x: 12.5, y: -4 },
        kitId: 'hauler',
        asteroidInteractions: 1,
        explorationVersion: 1,
        snapshotVersion: SNAPSHOT_VERSION,
      },
    })
  ).toEqual({
    ok: true,
    command: {
      type: 'join',
      id: 'pilot',
      name: 'Pilot',
      position: { x: 12.5, y: -4 },
      kitId: 'hauler',
      takeover: false,
    },
  });
});

test('a join carries a well-formed guest key, page session and takeover, or is refused loudly; an older client’s malformed key is stale', () => {
  const join = (fields: Record<string, unknown>) =>
    decodeClientCommand({
      type: 'join',
      id: 'pilot',
      data: {
        name: 'Pilot',
        position: { x: 0, y: 0 },
        asteroidInteractions: 1,
        explorationVersion: 1,
        snapshotVersion: SNAPSHOT_VERSION,
        ...fields,
      },
    });
  const key = 'd'.repeat(64);
  const page = 'e'.repeat(32);
  expect(join({ resumeToken: key, pageSession: page, takeover: true })).toMatchObject({
    ok: true,
    command: { resumeToken: key, pageSession: page, takeover: true },
  });
  for (const resumeToken of ['', 'D'.repeat(64), 'd'.repeat(63), 7, null]) {
    // A current client (page session) never sends one, so it is refused.
    expect(join({ resumeToken, pageSession: page })).toEqual({
      ok: false,
      messageType: 'join',
      error: 'Invalid guest key',
    });
    // A cached older client's stored token from before guest keys names no
    // pilot: the command carries no key, only that it was stale.
    const older = join({ resumeToken });
    expect(older).toMatchObject({ ok: true, command: { staleResumeToken: true } });
    expect(older.ok && 'resumeToken' in older.command).toBe(false);
  }
  for (const pageSession of ['', 'e'.repeat(31), 'E'.repeat(32), 3]) {
    expect(join({ resumeToken: key, pageSession })).toEqual({
      ok: false,
      messageType: 'join',
      error: 'Invalid page session',
    });
  }
  for (const takeover of [false, 'true', 1]) {
    expect(join({ resumeToken: key, pageSession: page, takeover })).toEqual({
      ok: false,
      messageType: 'join',
      error: 'Invalid takeover request',
    });
  }
});

test('joins without the asteroid interaction capability ask the client to refresh', () => {
  for (const asteroidInteractions of [undefined, 2, '1']) {
    expect(
      decodeClientCommand({
        type: 'join',
        data: {
          id: 'pilot',
          name: 'Pilot',
          position: { x: 0, y: 0 },
          snapshotVersion: SNAPSHOT_VERSION,
          asteroidInteractions,
          explorationVersion: 1,
        },
      })
    ).toEqual({
      ok: false,
      messageType: 'join',
      error: 'Client update required; refresh GeoRoids',
      reason: 'outdated-protocol',
    });
  }
});

test('join coordinates must be finite numbers', () => {
  expect(
    decodeClientCommand({
      type: 'join',
      data: {
        id: 'pilot',
        name: 'Pilot',
        position: { x: '12.5px', y: '-4' },
        snapshotVersion: SNAPSHOT_VERSION,
        asteroidInteractions: 1,
        explorationVersion: 1,
      },
    })
  ).toEqual({
    ok: false,
    messageType: 'join',
    error: 'Join position is outside the world or invalid',
  });
});

test('Hauler utility slot commands accept all current tools', () => {
  for (const utilityId of ['tow_cable', 'resource_tap', 'boost_coupling']) {
    expect(
      decodeClientCommand({
        type: 'setHaulerUtility',
        id: 'pilot',
        data: { utilityId },
      })
    ).toEqual({
      ok: true,
      command: { type: 'setHaulerUtility', id: 'pilot', utilityId },
    });
  }
  expect(
    decodeClientCommand({
      type: 'setHaulerUtility',
      id: 'pilot',
      data: { utilityId: 'inventory' },
    })
  ).toEqual({
    ok: false,
    messageType: 'setHaulerUtility',
    error: 'Invalid Hauler utility',
  });
});

test('Scout utility commands accept current tools and reject the retired furnace token', () => {
  for (const utilityId of ['mineral_scan', 'survey_probe']) {
    expect(
      decodeClientCommand({ type: 'setScoutUtility', id: 'pilot', data: { utilityId } })
    ).toEqual({
      ok: true,
      command: { type: 'setScoutUtility', id: 'pilot', utilityId },
    });
  }
  for (const utilityId of ['build_furnace', 'tow_cable', 'constructor', null]) {
    expect(
      decodeClientCommand({ type: 'setScoutUtility', id: 'pilot', data: { utilityId } })
    ).toEqual({
      ok: false,
      messageType: 'setScoutUtility',
      error: 'Invalid Scout utility',
    });
  }
});

test('retired client commands are rejected at the wire boundary', () => {
  for (const type of [
    'asteroidTool',
    'asteroidInput',
    'satellitePickupCollected',
    'chat',
    'clientLog',
    // The server deploys a stored satellite itself; no client chooses one.
    'equipSatellite',
    // The wall is the server's own geometry; no client reports a collision.
    'collisionDamage',
  ]) {
    expect(decodeClientCommand({ type, data: {} })).toEqual({
      ok: false,
      messageType: type,
      error: `Unknown message type: ${type}`,
      logUnknown: true,
    });
  }
});

test('malformed current commands retain their action-specific error policy', () => {
  expect(decodeClientCommand({ type: 'shoot', id: 'pilot', data: { laserStart: null } })).toEqual({
    ok: false,
    messageType: 'shoot',
    error: 'Missing finite laser coordinates for shoot',
  });
});

test('heartbeat probe identities are echoed only after integer validation while bare pings work', () => {
  expect(decodeClientCommand({ type: 'ping' })).toEqual({ ok: true, command: { type: 'ping' } });
  expect(decodeClientCommand({ type: 'ping', probeId: 12 })).toEqual({
    ok: true,
    command: { type: 'ping', probeId: 12 },
  });
  for (const probeId of [0, -1, 1.5, '12', null, Number.MAX_SAFE_INTEGER + 1]) {
    expect(decodeClientCommand({ type: 'ping', probeId }).ok).toBe(false);
  }
});

test('pose updates may latch overlay hold without extra pose keys', () => {
  expect(
    decodeClientCommand({
      type: 'update',
      id: 'pilot',
      data: {
        position: { x: 1, y: 2 },
        velocity: { x: 0, y: 0 },
        angle: 0,
        thrusting: false,
        overlayHold: true,
        motionEpoch: 0,
        motionSequence: 1,
      },
    })
  ).toEqual({
    ok: true,
    command: {
      type: 'update',
      id: 'pilot',
      update: {
        position: { x: 1, y: 2 },
        velocity: { x: 0, y: 0 },
        angle: 0,
        thrusting: false,
        overlayHold: true,
      },
      motionEpoch: 0,
      motionSequence: 1,
    },
  });
});

test('world remains negotiation is additive and rejects malformed offers', () => {
  const join = {
    type: 'join',
    id: 'pilot',
    name: 'Pilot',
    data: {
      position: { x: 0, y: 0 },
      snapshotVersion: SNAPSHOT_VERSION,
      asteroidInteractions: 1,
      explorationVersion: 1,
    },
  };
  expect(decodeClientCommand(join).ok).toBe(true);
  const current = decodeClientCommand({ ...join, data: { ...join.data, worldRemains: 1 } });
  expect(current).toMatchObject({ ok: true, command: { worldRemains: 1 } });
  for (const worldRemains of [2, '1', true, {}]) {
    expect(decodeClientCommand({ ...join, data: { ...join.data, worldRemains } }).ok).toBe(false);
  }
});
