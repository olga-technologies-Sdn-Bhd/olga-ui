import type { Connection, RelationshipInteraction, SciContact, SciLifecycle, SciReachOut, SciSummary } from '../api/types';

// Use the original acceptance timestamp, never the latest meeting or score.
export function connectionDetails(origin: Connection['connection_source'], connectedAt?: string | null, eventLabel?: string) {
  const source = origin === 'EVENT'
    ? eventLabel ? 'Connected at ' + eventLabel : 'Connected at an event'
    : origin === 'GO_LIVE' ? 'Connected through Go Live'
    : origin === 'PHONE_CONTACT' ? 'Connected on Ol-ga through a phone contact'
    : origin === 'INVITATION' ? 'Connected by invitation'
    : 'Connected on Ol-ga';
  const date = connectedAt ? new Date(connectedAt) : null;
  return date && Number.isFinite(date.getTime())
    ? source + ' · ' + date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      + ' · ' + date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })
    : source;
}

// Scores, bands, lifecycle states and counts are the server's, shown as sent.
// Nothing here works out a score or a band; it only words what the server says.

// Whole number, 0-100. null when the server sent no score.
export function displayScore(score: number | null | undefined): number | null {
  return typeof score === 'number' && Number.isFinite(score) ? Math.min(100, Math.max(0, Math.round(score))) : null;
}

export function interactionLabel(item: RelationshipInteraction): string {
  let state = humanize(item.status);
  if (item.status === 'VERIFIED') state = 'Confirmed';
  else if (item.status === 'EXPIRED' && item.verified_at) state = 'Previously confirmed';
  else if (item.own_decision === 'DENY') state = 'Did not meet';
  else if (item.can_respond) state = 'Awaiting your response';
  else if (item.status === 'PENDING') state = 'Awaiting confirmation';
  else if (item.status === 'DENIED') state = 'Confirmation unsuccessful';
  return [humanize(item.outcome_type), state, item.meeting_result_code && humanize(item.meeting_result_code)].filter(Boolean).join(' · ');
}

// The server's band: REPOSITORY (under 10), WAITLIST (10-29), NETWORK (30+).
const BAND_LABEL: Record<string, string> = { REPOSITORY: 'Repository', WAITLIST: 'Waitlist', NETWORK: 'High match' };
export const bandLabel = (band: string): string | null => BAND_LABEL[band] ?? null;

const LIFECYCLE_LABEL: Record<string, string> = {
  ESTIMATED: 'Estimated',
  INVITED: 'Invited',
  JOINED: 'Joined',
  REQUEST_PENDING: 'Request pending',
  CONNECTED: 'Connected',
  REMOVED: 'Removed',
};
export const lifecycleLabel = (state: SciLifecycle): string => LIFECYCLE_LABEL[state] ?? humanize(state);

// "KEY_SUPPLIER" -> "Key supplier".
export function humanize(code: string): string {
  const words = code.trim().toLowerCase().replace(/_+/g, ' ');
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

// Removed and blocked people may stay as frozen history, but are not active.
export const isHistory = (c: Pick<SciContact, 'lifecycle_state' | 'frozen_at'>): boolean =>
  c.lifecycle_state === 'REMOVED' || !!c.frozen_at;

// Counts as big numbers with separators; never capped (1742 shows as 1,742).
export const formatCount = (n: number): string => n.toLocaleString('en-US');

// Scores are up to date when the server says READY; anything else means they
// are being recalculated and the last numbers stay on screen.
export const isRecalculating = (summary: Pick<SciSummary, 'projection_status'> | null | undefined): boolean =>
  !!summary && summary.projection_status !== 'READY';

// Safe to read from a server answer of any shape (an older or newer server must
// never crash a screen): a count that is not a number is treated as unknown.
export function countOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// A page that follows: new people go on the end, people already shown are
// updated where they are. Cursors may repeat a row, so this never doubles one.
export function appendPage<T extends { link_id: string }>(existing: T[], page: T[]): T[] {
  const next = [...existing];
  const at = new Map(next.map((c, i) => [c.link_id, i]));
  for (const c of page) {
    const i = at.get(c.link_id);
    if (i === undefined) {
      at.set(c.link_id, next.length);
      next.push(c);
    } else {
      next[i] = c;
    }
  }
  return next;
}

export function sameSciSnapshot(a: SciSummary, b: SciSummary): boolean {
  return a.projection_version === b.projection_version &&
    (a.e_tag && b.e_tag ? a.e_tag === b.e_tag : a.as_of === b.as_of);
}

export async function readSciPages(
  fetchPage: (cursor: string | null) => Promise<{ items: SciContact[]; next_cursor?: string | null }>,
  current: () => boolean,
): Promise<SciContact[]> {
  const people = new Map<string, SciContact>();
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    if (!current()) return [];
    const page = await fetchPage(cursor);
    if (!current()) return [];
    for (const person of page.items) people.set(person.link_id, person);
    cursor = page.next_cursor ?? null;
    if (cursor && seen.has(cursor)) throw new Error('Repeated SCI cursor');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return Array.from(people.values());
}

// Reach-out items name only a link_id; the name comes from the contact list.
export function reachOutName(item: Pick<SciReachOut, 'link_id'>, contacts: SciContact[]): string {
  return contacts.find((c) => c.link_id === item.link_id)?.label ?? 'Someone you know';
}
