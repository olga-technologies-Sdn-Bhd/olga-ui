import { environment } from '../config/environments/selected';

// The venue's check-in QR (Core). Two forms:
//   <inviteLinkBase>/c/<eventId>#<token>          the https link: a phone's camera opens it in
//                                                 the app, or in Core's check-in page (store
//                                                 links) when Ol-ga isn't installed
//   olga://check-in?event_id=...&token=...        older codes, and the page's "Open Ol-ga" button
// Read without URL(), which Hermes only partly supports. Any scheme is
// accepted for the second form (dev and prod apps use different ones). Anything
// else is not a check-in code.
export type CheckInCode = { eventId: string; token: string };

export const checkInLinkBase = environment.inviteLinkBase ?? environment.coreApiUrl;

const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function readCheckInCode(raw: string | null | undefined, linkBase = checkInLinkBase): CheckInCode | null {
  const text = (raw ?? '').trim();
  if (linkBase) {
    const link = new RegExp(`^${escape(linkBase.replace(/\/+$/, ''))}/c/([^/?#]+)/?#(.+)$`, 'i').exec(text);
    if (link) return EVENT_ID.test(link[1]) && TOKEN.test(link[2]) ? { eventId: link[1], token: link[2] } : null;
  }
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
