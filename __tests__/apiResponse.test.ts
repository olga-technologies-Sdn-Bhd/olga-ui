import * as Keychain from 'react-native-keychain';
import { INVALID_RESPONSE, isTransient, makeApiClient, REQUEST_CANCELLED, setMemberIdProvider, TIMEOUT } from '../src/api/client';
import { cached, clearCache } from '../src/api/offlineCache';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
}));

const client = makeApiClient('https://example.invalid');
const originalFetch = globalThis.fetch;

function response(status: number, text: () => Promise<string>, headers: Record<string, string> = {}): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: '',
    headers: { get: (name: string) => headers[name] ?? null },
    text,
  } as unknown as Response;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
});

it('keeps the timeout active after the response headers arrive', async () => {
  jest.useFakeTimers();
  globalThis.fetch = jest.fn(async (_url: RequestInfo, options?: RequestInit) =>
    response(200, () => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })));
  const request = client.get('/slow', { timeoutMs: 100 });
  const result = expect(request).rejects.toMatchObject({ code: TIMEOUT });
  await Promise.resolve();
  jest.advanceTimersByTime(100);
  await result;
});

it('classifies malformed success bodies separately from offline failures', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue(response(200, async () => '<html>', { 'X-Correlation-Id': 'trace-1' }));
  await expect(client.get('/bad')).rejects.toMatchObject({
    code: INVALID_RESPONSE, status: 200, correlationId: 'trace-1',
  });
});

it('does not fetch or retry a request cancelled by its caller', async () => {
  const fetchMock = jest.fn();
  globalThis.fetch = fetchMock;
  const owner = new AbortController();
  owner.abort();
  const error = await client.get('/cancelled', { signal: owner.signal }).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ code: REQUEST_CANCELLED });
  expect(isTransient(error)).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('accepts a standard HTTP-date Retry-After header', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-07T10:00:00Z'));
  globalThis.fetch = jest.fn().mockResolvedValue(response(429, async () => '{"code":"RATE_LIMITED"}', {
    'Retry-After': 'Mon, 07 Dec 2026 10:00:15 GMT',
  }));
  await expect(client.get('/limited')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 15 });
});

it('discards a cache response that arrives after the member cache was cleared', async () => {
  setMemberIdProvider(() => 'member-a');
  try {
    let respond!: (value: string) => void;
    const request = cached('profile', () => new Promise<string>((resolve) => { respond = resolve; }));
    await clearCache('member-a');
    respond('previous session data');
    await expect(request).rejects.toMatchObject({ code: REQUEST_CANCELLED });
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  } finally {
    setMemberIdProvider(() => null);
  }
});
