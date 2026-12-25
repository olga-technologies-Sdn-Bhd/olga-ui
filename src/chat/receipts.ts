import { ApiError, newIdempotencyKey } from '../api/client';
import { coreApi } from '../api/core';

// "Delivered" for the sender's ticks: one receipt for the newest of their
// messages is enough (Core counts everything at or below it). Each receipt
// keeps its Idempotency-Key and its time until it goes through, so a retry is
// the same request (the server refuses a key that comes back with a different
// body); once saved it isn't sent again.
const pending = new Map<string, { key: string; deliveredAt: string }>();
const done = new Set<string>();
const MAX_DONE = 500;

export async function markDelivered(messageId: string) {
  if (done.has(messageId)) return;
  let receipt = pending.get(messageId);
  if (!receipt) {
    receipt = { key: newIdempotencyKey(), deliveredAt: new Date().toISOString() };
    pending.set(messageId, receipt);
  }
  try {
    await coreApi.saveReceipt(messageId, { delivered_at: receipt.deliveredAt }, { idempotencyKey: receipt.key });
  } catch (e) {
    // No answer: try again next time with the same key. Anything else
    // (deleted, my own message, key reused) won't get better.
    if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) return;
  }
  pending.delete(messageId);
  done.add(messageId);
  if (done.size > MAX_DONE) done.delete(done.values().next().value as string);
}
