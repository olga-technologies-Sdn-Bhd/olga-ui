// The venue's check-in QR (Core): olga://check-in?event_id=...&token=...
// Read without URL(), which Hermes only partly supports. Any scheme is
// accepted (dev and prod apps use different ones); the path must be
// check-in and both values present. Anything else is not a check-in code.
export type CheckInCode = { eventId: string; token: string };

export function readCheckInCode(raw: string | null | undefined): CheckInCode | null {
  const text = (raw ?? '').trim();
  const m = /^[a-z][a-z0-9+.-]*:\/\/check-in\/?\?(.+)$/i.exec(text);
  if (!m) return null;
  const params: Record<string, string> = {};
  for (const part of m[1].split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      params[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
    } catch {
      return null;
    }
  }
  const eventId = params.event_id?.trim();
  const token = params.token?.trim();
  return eventId && token ? { eventId, token } : null;
}

// Check-in is open from 2 hours before the start until the event ends
// (the server decides; this only shapes the button).
export const CHECK_IN_OPENS_BEFORE_MS = 2 * 60 * 60 * 1000;

export function checkInWindow(startsAt: string, endsAt: string, now = Date.now()): 'before' | 'open' | 'closed' {
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 'open';
  if (now < start - CHECK_IN_OPENS_BEFORE_MS) return 'before';
  if (now > end) return 'closed';
  return 'open';
}
