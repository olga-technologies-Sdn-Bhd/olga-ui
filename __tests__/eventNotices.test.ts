import type { InAppNotification } from '../src/api/types';
import { droppedBecauseCancelled, eventNotices } from '../src/events/notices';

function note(id: string, purpose: string, event: string, at: string, extra: Partial<InAppNotification> = {}): InAppNotification {
  return {
    notification_id: id, purpose_code: purpose, resource_type: 'EVENT', resource_id: event, template_code: purpose,
    status: 'PENDING', scheduled_at: at, expires_at: '2030-01-01T00:00:00Z', created_at: at, ...extra,
  };
}

describe('event notices', () => {
  test('keeps only event changes and cancellations', () => {
    expect(eventNotices([note('a', 'CONNECTION_ACCEPTED', 'c1', '2026-12-10T00:00:00Z')])).toEqual([]);
  });

  test('carries the name and the reason', () => {
    const [n] = eventNotices([note('a', 'EVENT_CANCELLED', 'e1', '2026-12-10T00:00:00Z', { event_name: 'Founders Night', cancellation_reason: 'Venue closed' })]);
    expect(n).toMatchObject({ eventId: 'e1', kind: 'cancelled', name: 'Founders Night', reason: 'Venue closed' });
  });

  test('a member-hosted cancellation can have no reason', () => {
    expect(eventNotices([note('a', 'EVENT_CANCELLED', 'e1', '2026-12-10T00:00:00Z')])[0].reason).toBeUndefined();
  });

  test('several changes to one event show once, the newest', () => {
    const out = eventNotices([
      note('old', 'EVENT_DETAILS_CHANGED', 'e1', '2026-12-10T00:00:00Z'),
      note('new', 'EVENT_DETAILS_CHANGED', 'e1', '2026-12-12T00:00:00Z'),
    ]);
    expect(out.map((n) => n.id)).toEqual(['new']);
  });

  test('a cancellation replaces changes to the same event', () => {
    const out = eventNotices([
      note('changed', 'EVENT_DETAILS_CHANGED', 'e1', '2026-12-12T00:00:00Z'),
      note('cancelled', 'EVENT_CANCELLED', 'e1', '2026-12-11T00:00:00Z'),
    ]);
    expect(out.map((n) => n.id)).toEqual(['cancelled']);
  });

  test('an event that ended is not treated as cancelled', () => {
    const now = Date.parse('2026-12-16T12:00:00Z');
    expect(droppedBecauseCancelled({ ends_at: '2026-12-16T11:00:00Z' }, now)).toBe(false);
    expect(droppedBecauseCancelled({ ends_at: '2026-12-16T13:00:00Z' }, now)).toBe(true);
  });
});
