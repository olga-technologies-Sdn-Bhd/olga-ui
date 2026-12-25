import type { InAppNotification } from '../api/types';

// An event the member registered for was changed or cancelled
// (GET /v1/notifications).
export type EventNotice = {
  id: string;
  eventId: string;
  kind: 'cancelled' | 'changed';
  name?: string;
  reason?: string;
  at: string;
};

// One notice per event, newest first. A cancellation replaces any earlier changes.
export function eventNotices(items: InAppNotification[]): EventNotice[] {
  const byEvent = new Map<string, EventNotice>();
  const newestFirst = [...items].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  for (const n of newestFirst) {
    const kind = n.purpose_code === 'EVENT_CANCELLED' ? 'cancelled' : n.purpose_code === 'EVENT_DETAILS_CHANGED' ? 'changed' : null;
    if (!kind || !n.resource_id) continue;
    const seen = byEvent.get(n.resource_id);
    if (seen && (seen.kind === 'cancelled' || kind === 'changed')) continue;
    byEvent.set(n.resource_id, {
      id: n.notification_id,
      eventId: n.resource_id,
      kind,
      name: n.event_name?.trim() || undefined,
      reason: n.cancellation_reason?.trim() || undefined,
      at: n.created_at,
    });
  }
  return [...byEvent.values()];
}

// An event that left the list counts as cancelled only if it hadn't ended:
// Core also drops events once they're completed.
export function droppedBecauseCancelled(event: { ends_at: string }, now = Date.now()) {
  return new Date(event.ends_at).getTime() > now;
}
