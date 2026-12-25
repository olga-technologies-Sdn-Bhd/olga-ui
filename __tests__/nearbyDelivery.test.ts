import { awaitingNearbyConfirmation, canExchangeNearby, deliverIfAuthorized, nearbyFailure, nearbyInbox, reconcileIncoming, type NearbyRequest } from '../src/nearby/types';

test('outbound cards require a server request before Bluetooth delivery', () => {
  const card = { direction: 'out', status: 'pending' } as const;
  expect(canExchangeNearby({ ...card, sync: {} })).toBe(false);
  expect(canExchangeNearby({ ...card, sync: { created: true, serverRequestId: 'r' } })).toBe(true);
});

for (const outcome of ['not-allowed', 'existing-request', 'already-connected'] as const) {
  test(outcome + ' stops queued cards, late accepts and name exchange', () => {
    const sync = { created: true, done: true, outcome, serverRequestId: 'r' };
    expect(nearbyFailure({ sync, status: 'pending' })).toBeTruthy();
    expect(canExchangeNearby({ direction: 'out', status: 'pending', sync })).toBe(false);
    expect(canExchangeNearby({ direction: 'out', status: 'accepted', sync })).toBe(false);
    expect(canExchangeNearby({ direction: 'in', status: 'accepted', sync })).toBe(false);
  });
}

test('an offline answer waits for a confirmed server connection', () => {
  const answer = { direction: 'in', status: 'accepted' } as const;
  expect(awaitingNearbyConfirmation({ ...answer, sync: {} })).toBe(true);
  expect(canExchangeNearby({ ...answer, sync: {} })).toBe(false);
  expect(canExchangeNearby({ ...answer, sync: { serverRequestId: 'r' } })).toBe(false);
  expect(canExchangeNearby({ ...answer, sync: { decided: true, done: true } })).toBe(false);
  expect(canExchangeNearby({ ...answer, sync: { serverRequestId: 'r', done: true, outcome: 'connected' } })).toBe(true);
});

test('offline, stale and denied checks never authorize a send, then reconnect checks again', async () => {
  const send = jest.fn(async () => {});
  const check = jest.fn(async () => ({ allowed: true }));
  check.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ allowed: false });
  await expect(deliverIfAuthorized(check, () => true, send)).rejects.toThrow('offline');
  expect(await deliverIfAuthorized(check, () => true, send)).toBe(false);
  expect(await deliverIfAuthorized(check, () => false, send)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(await deliverIfAuthorized(check, () => true, send)).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(4);
});

test('another phone can resolve a pending card or supersede an offline decision', () => {
  const card: NearbyRequest = {
    id: 'local', direction: 'in', status: 'pending', createdAt: 1, delivered: false,
    peer: { v: 1, m: 'peer', h: 'Member', w: 'Meet', i: 'M' }, sync: { serverRequestId: 'remote' },
  };
  const closed = { request_id: 'remote', status: 'CLOSED' } as const;
  expect(reconcileIncoming(card)).toBe(card);
  expect(reconcileIncoming(card, { ...closed, request_id: 'other' })).toBe(card);
  const terminal = reconcileIncoming(card, closed)!;
  expect(terminal).toMatchObject({ status: 'closed', sync: { done: true } });
  const inbox = nearbyInbox([terminal]);
  expect(inbox.nearby).toEqual([]);
  expect(inbox.showServer({ request_id: 'remote' })).toBe(false);
  expect(inbox.showServer({ request_id: 'new', nearby_id: card.id })).toBe(true);
  expect(reconcileIncoming({ ...card, status: 'accepted' }, closed)).toMatchObject({ status: 'closed' });
  expect(reconcileIncoming(card, { ...closed, status: 'UNAVAILABLE' })).toBeNull();
  const queued = { ...card, status: 'declined' } as const;
  expect(reconcileIncoming(queued, { ...closed, status: 'PENDING' })).toBe(queued);
  const connected = reconcileIncoming(queued, {
    request_id: 'remote', nearby_id: 'local', status: 'CONNECTED', display_name: 'Alex',
  });
  expect(connected).toMatchObject({ status: 'accepted', peerName: 'Alex', delivered: true,
    sync: { decided: true, done: true, outcome: 'connected' } });
  expect(reconcileIncoming({ ...card, direction: 'out' }, closed)).toMatchObject({ status: 'pending' });
  expect(reconcileIncoming(card, { ...closed, nearby_id: 'other', status: 'CONNECTED' })).toBeNull();
});
