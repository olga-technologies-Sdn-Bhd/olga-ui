import { reconcileReminder, reminderPhase, RESTART_MS, WARNING_MS } from '../src/reminders/liveExpiry';

const until = 120 * 60_000;
const live = { id: 'share-1', until, want: 'Meet mentors' };

test('warning starts exactly five minutes before expiry, including a five-minute session', () => {
  expect(WARNING_MS).toBe(300_000);
  expect(reminderPhase(live, until - WARNING_MS - 1)).toBeNull();
  expect(reminderPhase(live, until - WARNING_MS)).toBe('warning');
  expect(reminderPhase({ ...live, until: WARNING_MS }, 0)).toBe('warning');
  expect(reminderPhase(live, until - 1)).toBe('warning');
  expect(reminderPhase(live, until)).toBe('restart');
});

test('keeping the same Want only offers a restart after expiry, for a limited time', () => {
  const kept = { ...live, choice: 'keep' as const };
  expect(reminderPhase(kept, until - 1)).toBeNull();
  const restored = reconcileReminder(kept, { ...live, want: undefined }, until - 1);
  expect(restored).toBe(kept);
  expect(reconcileReminder(restored, null, until)?.want).toBe(live.want);
  expect(reminderPhase(restored, until)).toBe('restart');
  expect(reconcileReminder(restored, null, until + RESTART_MS)).toBeNull();
});

test('early stops, dismissals and event closure prevent reuse', () => {
  expect(reconcileReminder(live, null, until - 1)).toBeNull();
  expect(reconcileReminder({ ...live, choice: 'dismiss' }, null, until)).toBeNull();
  expect(reminderPhase({ ...live, eventId: 'event', eventEnd: until }, until)).toBeNull();
  expect(reconcileReminder({ ...live, want: undefined }, null, until)).toBeNull();
});

test('extension replaces warning, changed Want is captured and replacement cannot inherit it', () => {
  const kept = { ...live, choice: 'keep' as const };
  const extended = reconcileReminder(kept, { ...live, until: until + WARNING_MS }, until - 1);
  expect(reminderPhase(extended, until - 1)).toBeNull();
  expect(reminderPhase(extended, until)).toBe('warning');
  expect(reconcileReminder(live, { ...live, want: 'New topic' }, 0)?.want).toBe('New topic');
  expect(reconcileReminder(live, { id: 'share-2', until }, 0)?.want).toBeUndefined();
  expect(reconcileReminder(live, { id: live.id, eventId: 'other', until }, 0)?.want).toBeUndefined();
});
