export const WARNING_MS = 5 * 60_000;
export const RESTART_MS = 10 * 60_000;
export type LiveSlot = 'event' | 'anywhere';
export type LiveWindow = {
  id: string;
  until: number;
  want?: string;
  eventId?: string;
  eventEnd?: number;
};
export type LiveReminder = LiveWindow & { choice?: 'keep' | 'dismiss' };

// Only an expired session can be reused. Early stops, pauses and replacements
// invalidate the previous draft. A new deadline gets its own reminder.
export function reconcileReminder(previous: LiveReminder | null, active: LiveWindow | null, now: number): LiveReminder | null {
  if (!active) {
    if (!previous || now < previous.until || now >= previous.until + RESTART_MS ||
        previous.choice === 'dismiss' || !previous.want || (previous.eventEnd ?? Infinity) <= now) return null;
    return previous;
  }
  if (!Number.isFinite(active.until) || now >= active.until + RESTART_MS) return null;
  if (previous?.id !== active.id || previous.eventId !== active.eventId) return active;
  const want = active.want || previous.want;
  if (previous.until !== active.until) return { ...active, want };
  if (previous.want === want && previous.eventEnd === active.eventEnd) return previous;
  return { ...previous, ...active, want };
}

export function reminderPhase(item: LiveReminder | null, now: number) {
  if (!item || item.choice === 'dismiss' || now < item.until - WARNING_MS ||
      now >= Math.min(item.until + RESTART_MS, item.eventEnd ?? Infinity)) return null;
  if (now >= item.until) return item.want ? 'restart' : null;
  return item.choice === 'keep' ? null : 'warning';
}
