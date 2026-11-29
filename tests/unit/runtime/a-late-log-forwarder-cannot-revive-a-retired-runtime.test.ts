import { expect, test, vi } from 'vitest';

const forwarding = vi.hoisted(() => {
  let accept: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    accept = resolve;
  });
  return { ready, accept: () => accept(), start: vi.fn(), stop: vi.fn(), send: vi.fn() };
});

vi.mock('../../../src/utils/logForwarder', async () => {
  await forwarding.ready;
  return {
    startClientLogForwarder: forwarding.start,
    stopClientLogForwarder: forwarding.stop,
    forwardLogToServer: forwarding.send,
  };
});
vi.mock('../../../src/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/constants')>();
  return {
    ...actual,
    LOGGING: { ...actual.LOGGING, WRITE_TO_CONSOLE: false, FORWARD_TO_SERVER: true },
  };
});

import { logger } from '../../../src/utils/Logger';

test('a deferred log import serves only the currently mounted runtime and stops on disposal', async () => {
  const first = logger.attachForwarding();
  logger.warn('NETWORK', 'Retired pilot event');
  first();
  const second = logger.attachForwarding();
  logger.warn('NETWORK', 'Current pilot event');
  forwarding.accept();
  await vi.waitFor(() => expect(forwarding.send).toHaveBeenCalledOnce());
  expect(forwarding.start).toHaveBeenCalledOnce();
  expect(forwarding.send.mock.calls[0]?.[0]).toContain('Current pilot event');
  expect(forwarding.send.mock.calls[0]?.[0]).not.toContain('Retired pilot event');
  second();
  expect(forwarding.stop).toHaveBeenCalledOnce();
  logger.warn('NETWORK', 'Unmounted event');
  await Promise.resolve();
  expect(forwarding.send).toHaveBeenCalledOnce();
  const third = logger.attachForwarding();
  logger.warn('NETWORK', 'Remounted event');
  await vi.waitFor(() => expect(forwarding.send).toHaveBeenCalledTimes(2));
  expect(forwarding.start).toHaveBeenCalledTimes(2);
  third();
  expect(forwarding.stop).toHaveBeenCalledTimes(2);
});

test('a teardown stop failure does not suppress the next mount reporting its first forwarding failure', () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const firstStop = vi.fn(() => {
      throw new Error('teardown close failed');
    });
    const first = logger.attachForwarding({
      startClientLogForwarder: vi.fn(),
      stopClientLogForwarder: firstStop,
      forwardLogToServer: vi.fn(),
    });
    logger.warn('NETWORK', 'first mount log');
    first();
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenLastCalledWith(expect.stringContaining('teardown close failed'));

    const second = logger.attachForwarding({
      startClientLogForwarder: vi.fn(),
      stopClientLogForwarder: vi.fn(),
      forwardLogToServer: vi.fn(() => {
        throw new Error('next mount send failed');
      }),
    });
    logger.warn('NETWORK', 'second mount log');
    expect(consoleError).toHaveBeenCalledTimes(2);
    expect(consoleError).toHaveBeenLastCalledWith(
      expect.stringContaining('next mount send failed')
    );
    second();
  } finally {
    consoleError.mockRestore();
  }
});
