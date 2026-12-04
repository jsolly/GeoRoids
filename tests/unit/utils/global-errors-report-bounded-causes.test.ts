import { afterEach, expect, test, vi } from 'vitest';
import { installGlobalErrorLogging } from '../../../src/utils/globalErrorLogging';
import { logger } from '../../../src/utils/Logger';

const cleanups: (() => void)[] = [];

function attach(): () => void {
  const dispose = installGlobalErrorLogging();
  cleanups.push(dispose);
  return dispose;
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.restoreAllMocks();
});

test('page-level errors retain a bounded cause without serializing rejection objects', () => {
  const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  attach();

  const source = new Error(
    `request failed https://example.test/play?resumeToken=private#state${'x'.repeat(3000)}`
  );
  window.dispatchEvent(new ErrorEvent('error', { error: source, message: source.message }));
  const rejection = new Event('unhandledrejection');
  Object.defineProperty(rejection, 'reason', {
    value: { resumeToken: 'must-not-serialize' },
  });
  window.dispatchEvent(rejection);

  const reportedError = log.mock.calls[0]?.[2];
  expect(reportedError).toBeInstanceOf(Error);
  expect(reportedError?.message).toBe('request failed https://example.test/play');
  expect(reportedError?.stack?.length).toBeLessThanOrEqual(2048);
  expect(log.mock.calls[1]?.[2]?.message).toBe('Unhandled non-Error rejection');
  expect(JSON.stringify(log.mock.calls)).not.toContain('must-not-serialize');
});

test('a ResizeObserver loop notice is a warning, not an uncaught page error', () => {
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  attach();

  // Browsers dispatch this notice with no Error object attached.
  window.dispatchEvent(
    new ErrorEvent('error', {
      message: 'ResizeObserver loop completed with undelivered notifications.',
    })
  );
  // Older browsers word the same notice without a trailing period.
  window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }));
  expect(error).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledWith(
    'STATE',
    'resize_observer_loop',
    expect.objectContaining({
      message: 'ResizeObserver loop completed with undelivered notifications.',
    })
  );
  expect(warn).toHaveBeenCalledWith(
    'STATE',
    'resize_observer_loop',
    expect.objectContaining({ message: 'ResizeObserver loop limit exceeded' })
  );
  warn.mockClear();

  // Other page errors without an Error object, such as a muted cross-origin script, still report.
  window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
  expect(warn).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith(
    'STATE',
    'global_error',
    expect.anything(),
    expect.objectContaining({ eventType: 'error' })
  );
  error.mockClear();

  // A thrown error that merely mentions ResizeObserver is still a real failure.
  const thrown = new Error('ResizeObserver loop completed with undelivered notifications.');
  window.dispatchEvent(new ErrorEvent('error', { error: thrown, message: thrown.message }));
  expect(error).toHaveBeenCalledWith(
    'STATE',
    'global_error',
    expect.any(Error),
    expect.objectContaining({ eventType: 'error' })
  );
});

test.each(['first-then-second', 'second-then-first'] as const)(
  'overlapping global error leases report once and detach only when the last lease ends (%s)',
  (order) => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const first = attach();
    const second = attach();

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('during overlap') }));
    expect(error).toHaveBeenCalledTimes(1);

    const releaseFirst = order === 'first-then-second' ? first : second;
    const releaseSecond = order === 'first-then-second' ? second : first;
    releaseFirst();
    releaseFirst();

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after first release') }));
    expect(error).toHaveBeenCalledTimes(2);

    releaseSecond();
    releaseSecond();

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after last release') }));
    expect(error).toHaveBeenCalledTimes(2);
  }
);

test('a partial addEventListener failure cleans up its first listener and leaves later installs working', () => {
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  const originalAdd = window.addEventListener.bind(window);
  let calls = 0;
  const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((...args) => {
    calls++;
    if (calls === 2) {
      throw new Error('blocked unhandledrejection listener');
    }
    return originalAdd(...(args as Parameters<typeof window.addEventListener>));
  });

  expect(() => installGlobalErrorLogging()).toThrow('blocked unhandledrejection listener');
  addSpy.mockRestore();

  window.dispatchEvent(new ErrorEvent('error', { error: new Error('should not be captured') }));
  expect(error).not.toHaveBeenCalled();

  const dispose = attach();
  window.dispatchEvent(new ErrorEvent('error', { error: new Error('captured after recovery') }));
  expect(error).toHaveBeenCalledTimes(1);
  dispose();
});
