import { expect, test } from 'vitest';
import { boundedDiagnosticError } from '../../../shared/stateDiagnostics';

test('a diagnostic error keeps its cause chain, code and aggregate members', () => {
  const disk = Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR' });
  const wrapped = new Error('Persistent world checkpoint failed', {
    cause: new Error('World store worker failed', { cause: disk }),
  });
  const bounded = boundedDiagnosticError(wrapped, 'fallback');
  expect(bounded.message).toBe('Persistent world checkpoint failed');
  const middle = bounded.cause as Error;
  expect(middle.message).toBe('World store worker failed');
  const root = middle.cause as Error & { code?: string };
  expect(root.message).toBe('database or disk is full');
  expect(root.code).toBe('ERR_SQLITE_ERROR');

  const aggregate = boundedDiagnosticError(
    new AggregateError(
      [wrapped, 'a plain string', { code: 42 }],
      'Server shutdown did not complete cleanly'
    ),
    'fallback'
  );
  expect(aggregate).toBeInstanceOf(AggregateError);
  expect((aggregate as AggregateError).errors.map((member: Error) => member.message)).toEqual([
    'Persistent world checkpoint failed',
    'a plain string',
    'Unknown error',
  ]);
});

test('a cyclic or endlessly nested error still produces a bounded diagnostic', () => {
  // These run inside the fatal-error handlers; throwing there would skip the shutdown.
  const selfCause = new Error('self');
  selfCause.cause = selfCause;
  const selfAggregate = new AggregateError([], 'self-aggregate');
  selfAggregate.errors.push(selfAggregate);
  selfAggregate.cause = selfCause;

  const bounded = boundedDiagnosticError(selfAggregate, 'fallback') as AggregateError;
  let depth = 0;
  for (let error: unknown = bounded; error instanceof Error; error = error.cause) {
    depth++;
  }
  expect(depth).toBeLessThanOrEqual(5);
  let nested = 0;
  for (
    let error: unknown = bounded;
    error instanceof AggregateError && error.errors.length > 0;
    error = error.errors[0]
  ) {
    nested++;
  }
  expect(nested).toBeLessThanOrEqual(4);
});

test('unreadable or empty error objects produce a safe bounded fallback without throwing', () => {
  const unreadable = new Error('never read');
  for (const key of ['message', 'name', 'stack', 'cause', 'code']) {
    Object.defineProperty(unreadable, key, {
      get() {
        throw new Error(`blocked ${key}`);
      },
    });
  }
  const hostileProxy = new Proxy(
    {},
    {
      getPrototypeOf() {
        throw new Error('blocked prototype');
      },
    }
  );

  const hostileAggregate = new AggregateError([new Error('readable member')], 'Hostile aggregate');
  Object.defineProperty(hostileAggregate.errors, '1', {
    enumerable: true,
    get() {
      throw new Error('blocked aggregate element');
    },
  });

  expect(boundedDiagnosticError(unreadable, 'Safe fallback').message).toBe('Safe fallback');
  expect(boundedDiagnosticError(hostileProxy, 'Safe fallback').message).toBe('Safe fallback');
  expect(boundedDiagnosticError(new Error('   '), 'Safe fallback').message).toBe('Safe fallback');
  expect(boundedDiagnosticError('   ', 'Safe fallback').message).toBe('Safe fallback');
  const boundedAggregate = boundedDiagnosticError(
    hostileAggregate,
    'Safe fallback'
  ) as AggregateError;
  expect(boundedAggregate).toBeInstanceOf(AggregateError);
  expect(boundedAggregate.message).toBe('Hostile aggregate');
  expect(boundedAggregate.errors.map((member: Error) => member.message)).toEqual([
    'readable member',
    'Unknown error',
  ]);
});
