import { answerInvitation, isInvited } from '../src/events/invitations';

const now = Date.parse('2026-12-16T10:00:00Z');

describe('isInvited', () => {
  test.each([
    ['INVITED', '2026-12-20T10:00:00Z', true],
    ['INVITED', '2026-12-15T10:00:00Z', false],
    ['REGISTERED', '2026-12-20T10:00:00Z', false],
    ['DECLINED', '2026-12-20T10:00:00Z', false],
    [undefined, '2026-12-20T10:00:00Z', false],
  ])('%s ending %s', (status, ends, expected) => {
    expect(isInvited({ registration_status: status, ends_at: ends }, now)).toBe(expected);
  });
});

describe('answerInvitation', () => {
  const invitation = (status: string, etag = '"3"') => ({ event_id: 'evt_1', member_id: 'mem_1', status, e_tag: etag });
  const api = (current = invitation('INVITED')) => ({
    getEventInvitation: jest.fn().mockResolvedValue(current),
    answerEventInvitation: jest.fn(async (_id: string, accept: boolean) => invitation(accept ? 'REGISTERED' : 'DECLINED', '"4"')),
  });

  test('accepts with the invitation’s current e_tag', async () => {
    const calls = api();
    await expect(answerInvitation(calls, 'evt_1', true, new Map(), () => 'key-1')).resolves.toBe('REGISTERED');
    expect(calls.answerEventInvitation).toHaveBeenCalledWith('evt_1', true, '"3"', 'key-1');
  });

  test('declines', async () => {
    await expect(answerInvitation(api(), 'evt_1', false, new Map(), () => 'key-1')).resolves.toBe('DECLINED');
  });

  test('sends nothing when it was already answered', async () => {
    const calls = api(invitation('REGISTERED'));
    await expect(answerInvitation(calls, 'evt_1', true, new Map(), () => 'key-1')).resolves.toBe('REGISTERED');
    expect(calls.answerEventInvitation).not.toHaveBeenCalled();
  });

  test('a retry after a failure uses the same key', async () => {
    const calls = api();
    calls.answerEventInvitation.mockRejectedValueOnce(new Error('offline'));
    const keys = new Map<string, string>();
    let n = 0;
    const newKey = () => `key-${++n}`;
    await expect(answerInvitation(calls, 'evt_1', true, keys, newKey)).rejects.toThrow('offline');
    await answerInvitation(calls, 'evt_1', true, keys, newKey);
    expect(calls.answerEventInvitation.mock.calls.map((c: unknown[]) => c[3])).toEqual(['key-1', 'key-1']);
  });
});
