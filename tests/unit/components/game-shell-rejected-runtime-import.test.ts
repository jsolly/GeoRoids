import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { GameRuntime } from '../../../src/runtime/gameRuntime';
import type { GamePresentation } from '../../../src/runtime/uiTypes';
import {
  FakeLogSocket,
  installFakeLogSocket,
  readForwardedLogRecords,
} from '../../support/fakeLogSocket';

const boundary = vi.hoisted(() => ({
  imported: vi.fn<() => Promise<void>>(),
  create: vi.fn<() => GameRuntime>(),
}));

vi.mock('../../../src/runtime/gameRuntime', async () => {
  await boundary.imported();
  return { createGameRuntime: boundary.create };
});

const readyView: GamePresentation = {
  menu: {
    initialName: '',
    fallbackName: 'Pilot 42',
    selectedKit: 'scout',
    preferences: { sound: false, music: false, haptics: false, hapticsAvailable: false },
    buildInfo: 'test-build',
  },
  inPlay: false,
  joining: false,
  joinError: null,
  failureNotice: null,
  overlay: null,
  inventory: null,
  townStore: null,
  townTravel: null,
  debug: null,
  network: null,
  hints: [],
  phone: null,
  spawnActive: false,
  controls: {
    inPlay: false,
    touchMode: false,
    status: '',
    braking: false,
    ability: {
      label: 'E',
      name: 'Ability',
      ready: false,
      active: false,
      cooling: false,
      unavailable: true,
      cooldownRatio: 0,
      pressed: false,
      disabled: true,
    },
    contourLock: {
      label: 'CONTOUR LOCK',
      name: 'Contour Lock',
      active: false,
      disabled: true,
      pressed: false,
    },
  },
};

let shell: ReturnType<typeof mount> | undefined;
let restoreWebSocket: (() => void) | undefined;

async function settle(): Promise<void> {
  for (let step = 0; step < 8; step++) {
    await Promise.resolve();
    flushSync();
  }
}

beforeEach(() => {
  restoreWebSocket = installFakeLogSocket();
  document.body.innerHTML = '';
  boundary.imported.mockReset();
  boundary.create.mockReset().mockReturnValue({
    commands: {
      crewAction: vi.fn(),
      signalHere: vi.fn(),
      join: vi.fn(),
      selectShip: vi.fn(),
      setPreference: vi.fn(),
      openInventory: vi.fn(),
      closeInventory: vi.fn(),
      inventoryPage: vi.fn(),
      equipSatellite: vi.fn(),
      equipUtility: vi.fn(),
      drawInventory: vi.fn(() => ({ refresh: vi.fn(), dispose: vi.fn() })),
      closeTownStore: vi.fn(),
      selectTownView: vi.fn(),
      purchaseTownOffer: vi.fn(),
      requestFurnaceTravel: vi.fn(),
      openUniverseMap: vi.fn(),
      closeUniverseMap: vi.fn(),
      mountUniverseMap: vi.fn(),
      mountTouchActions: vi.fn(() => () => {}),
      selectToolSlot: vi.fn(),
      activateHint: vi.fn(),
      toggleDebugHud: vi.fn(),
      readDiagnostics: vi.fn(() => ''),
      captureDiagnostics: vi.fn(() => ({
        state: { version: 1, capturedAt: new Date().toISOString(), sessionId: 'test-page' },
        recentLogs: [],
      })),
      startPhoneCollection: vi.fn(),
      stopPhoneCollection: vi.fn(),
      recoverPhoneCollection: vi.fn(),
      downloadPhoneCollection: vi.fn(async () => null),
    },
    subscribe: vi.fn((listener) => {
      listener(readyView);
      return () => {};
    }),
    dispose: vi.fn(),
  });
});

afterEach(async () => {
  if (shell) {
    await unmount(shell);
  }
  shell = undefined;
  vi.restoreAllMocks();
  restoreWebSocket?.();
  restoreWebSocket = undefined;
});

test('a rejected runtime-chunk import in GameShell forwards a redacted startup record before runtime creation and recovers on Retry', async () => {
  boundary.imported
    .mockRejectedValueOnce(
      new Error(
        'Failed to fetch dynamically imported module: https://www.georoids.com/_astro/gameRuntime.stale.js?resumeToken=secret-value#frag'
      )
    )
    .mockResolvedValueOnce(undefined);

  const { default: GameShell } = await import('../../../src/components/game/GameShell.svelte');
  shell = mount(GameShell, { target: document.body });
  await vi.dynamicImportSettled();
  await settle();

  expect(boundary.create).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain('secret-value');
  expect(FakeLogSocket.instances).toHaveLength(1);
  const logSocket = FakeLogSocket.instances[0];
  if (!logSocket) {
    throw new Error('Expected GameShell startup log socket');
  }
  logSocket.open();
  const records = readForwardedLogRecords(logSocket);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    category: 'RUNTIME',
    level: 'error',
    message: 'Game runtime failed to initialize',
    context: { attempt: 1 },
  });
  expect(JSON.stringify(records[0])).toContain(
    'https://www.georoids.com/_astro/gameRuntime.stale.js'
  );
  expect(JSON.stringify(records[0])).not.toContain('secret-value');

  const retry = [...document.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Retry'
  );
  if (!retry) {
    throw new Error('Missing Retry button');
  }
  retry.click();
  await vi.dynamicImportSettled();
  await settle();

  expect(boundary.create).toHaveBeenCalledTimes(1);
  const startGame = document.querySelector('#start-game');
  expect(startGame instanceof HTMLButtonElement && !startGame.disabled).toBe(true);
  expect(FakeLogSocket.instances).toHaveLength(1);

  await unmount(shell);
  shell = undefined;
  expect(logSocket.closed).toBe(true);
});
