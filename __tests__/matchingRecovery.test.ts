import { ApiError, REQUEST_CANCELLED } from '../src/api/client';
import { checkSharingTarget, findMatches, liveMinutes, stopGeneralSharing } from '../src/api/matching';
import { coreApi } from '../src/api/core';
import { nlpApi } from '../src/api/nlp';

jest.mock('../src/api/core', () => ({ coreApi: { getMyProfile: jest.fn(), getMember: jest.fn(), publishSharing: jest.fn() } }));
jest.mock('../src/api/nlp', () => ({
  intentIdFor: (context: string, type: string) => context + '-' + type,
  nlpApi: { createIntent: jest.fn(), getIntent: jest.fn(), requestMatches: jest.fn(), getMatchRequest: jest.fn(), stopGeneralSharing: jest.fn() },
}));

const input = {
  contextId: 'event', expiresAt: '2030-01-01T00:00:00Z',
  wantText: 'Looking for experienced regional partners for healthcare distribution',
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(coreApi.getMyProfile).mockResolvedValue({ offerings: [] } as never);
});
afterEach(() => jest.useRealTimers());

it('supports custom minutes and resets obsolete or invalid durations', () => {
  expect([5, 37, 120].map(liveMinutes)).toEqual([5, 37, 120]);
  expect(['event', 0, 121, 2.5, 1440].map(liveMinutes)).toEqual([60, 60, 60, 60, 60]);
});

it('never starts Anywhere sharing during preparation, even with a sharing version', async () => {
  jest.mocked(nlpApi.createIntent).mockResolvedValueOnce({ status: 'MATCH_READY' } as never);
  const onPublished = jest.fn();
  await expect(findMatches({
    ...input, contextId: 'GENERAL', prepareOnly: true, sharingVersion: '"1"', onPublished,
  })).resolves.toEqual([]);
  expect(coreApi.publishSharing).not.toHaveBeenCalled();
  expect(onPublished).not.toHaveBeenCalled();
  expect(nlpApi.requestMatches).not.toHaveBeenCalled();
});

it('prepares a session WANT without publishing or searching before Live starts', async () => {
  jest.mocked(nlpApi.createIntent).mockResolvedValueOnce({ status: 'MATCH_READY' } as never);
  await expect(findMatches({ ...input, prepareOnly: true })).resolves.toEqual([]);
  expect(nlpApi.createIntent).toHaveBeenCalledWith(expect.objectContaining({
    intent_id: 'event-WANT', context_id: 'event', text: input.wantText,
  }), undefined, expect.anything());
  expect(coreApi.publishSharing).not.toHaveBeenCalled();
  expect(nlpApi.requestMatches).not.toHaveBeenCalled();
});

it('does not publish or search when the caller has already cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(findMatches({ ...input, signal: controller.signal })).rejects.toMatchObject({ code: REQUEST_CANCELLED });
  expect(nlpApi.createIntent).not.toHaveBeenCalled();
  expect(nlpApi.requestMatches).not.toHaveBeenCalled();
});

it('shares one time budget with setup and cancels a slow read', async () => {
  jest.useFakeTimers();
  jest.mocked(coreApi.getMyProfile).mockImplementation(options => new Promise((_, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new ApiError(0, REQUEST_CANCELLED, 'cancelled')));
  }));
  const result = expect(findMatches({ ...input, timeoutMs: 1000 })).rejects.toMatchObject({ reason: 'TIMED_OUT' });
  await jest.advanceTimersByTimeAsync(1000);
  await result;
  expect(nlpApi.createIntent).not.toHaveBeenCalled();
});

it('settles an already-sent sharing write but sends no further writes after cancellation', async () => {
  let finish!: (value: never) => void;
  let notifyStarted!: () => void;
  const started = new Promise<void>(resolve => { notifyStarted = resolve; });
  jest.mocked(nlpApi.createIntent).mockImplementation(() => new Promise(resolve => { finish = resolve; notifyStarted(); }));
  const controller = new AbortController();
  const result = expect(findMatches({ ...input, signal: controller.signal })).rejects.toMatchObject({ code: REQUEST_CANCELLED });
  await started;
  expect(nlpApi.createIntent).toHaveBeenCalledTimes(1);
  controller.abort();
  finish({ status: 'PROCESSING', etag: '1' } as never);
  await result;
  expect(nlpApi.requestMatches).not.toHaveBeenCalled();
});

it('retries a cold stop with the same version and idempotency key', async () => {
  jest.useFakeTimers();
  const stop = jest.mocked(nlpApi.stopGeneralSharing);
  stop.mockRejectedValueOnce(new ApiError(504, 'HTTP_504', 'Gateway timeout')).mockResolvedValueOnce(undefined);
  const done = stopGeneralSharing('"7"');
  await jest.advanceTimersByTimeAsync(2000);
  await done;
  expect(stop).toHaveBeenCalledTimes(2);
  const [first, retry] = stop.mock.calls;
  expect(first[0]?.idempotencyKey).toBeTruthy();
  expect(retry[0]?.idempotencyKey).toEqual(first[0]?.idempotencyKey);
  expect(retry[0]?.headers?.['If-Match']).toBe('"7"');
  expect(retry[0]?.timeoutMs).toBeGreaterThanOrEqual(50000);
});

it('does not blindly retry a version conflict', async () => {
  const stop = jest.mocked(nlpApi.stopGeneralSharing);
  stop.mockRejectedValueOnce(new ApiError(409, 'SHARING_CHANGED', 'Changed'));
  await expect(stopGeneralSharing('"8"')).rejects.toMatchObject({ code: 'SHARING_CHANGED' });
  expect(stop).toHaveBeenCalledTimes(1);
});

it('pins the published session before matching finishes, even if matching fails', async () => {
  const published = { general_share_id: 'first', general_until: input.expiresAt, e_tag: '"2"' };
  jest.mocked(nlpApi.createIntent).mockResolvedValueOnce({ status: 'MATCH_READY' } as never);
  jest.mocked(coreApi.publishSharing).mockResolvedValueOnce(published as never);
  const onPublished = jest.fn();
  jest.mocked(nlpApi.requestMatches).mockRejectedValueOnce(new Error('offline'));
  await expect(findMatches({ ...input, contextId: 'GENERAL', sharingVersion: '"1"', shareId: 'first', onPublished })).rejects.toThrow();
  expect(onPublished).toHaveBeenCalledWith(published);
});

it('refuses to stop a different or unidentified grant, including on retry', () => {
  const live = { general_share_id: 'second', general_until: input.expiresAt, e_tag: '"3"' } as const;
  expect(() => checkSharingTarget('first', live as never)).toThrow();
  expect(() => checkSharingTarget(undefined, live as never)).toThrow();
  expect(() => checkSharingTarget('second', live as never)).not.toThrow();
  expect(() => checkSharingTarget('first', { e_tag: '"4"' } as never)).not.toThrow();
});
