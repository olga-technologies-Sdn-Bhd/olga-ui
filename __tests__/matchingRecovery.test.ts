import { ApiError, REQUEST_CANCELLED } from '../src/api/client';
import { findMatches } from '../src/api/matching';
import { coreApi } from '../src/api/core';
import { nlpApi } from '../src/api/nlp';

jest.mock('../src/api/core', () => ({ coreApi: { getMyProfile: jest.fn(), getMember: jest.fn() } }));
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
