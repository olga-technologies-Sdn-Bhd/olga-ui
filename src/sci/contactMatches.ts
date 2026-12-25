import { ApiError, newIdempotencyKey, withRetries } from '../api/client';
import { coreApi } from '../api/core';
import type { ContactMatch, ContactMatchItem } from '../api/types';
import { guessDialCode, looksLikeEmail, phoneForImport, RawContact } from './contacts';

const PER_CALL = 500;
// Core allows 30 calls in 10 minutes.
const MAX_CALLS = 10;

export type KnownMember = ContactMatch & { contactName: string };

// Every email and number, once each, under a running number: Ol-ga gets no
// names. names[ref] is whose it is in the member's contacts.
export function matchItems(raw: RawContact[]): { items: ContactMatchItem[]; names: string[] } {
  const dialCode = guessDialCode(raw);
  const items: ContactMatchItem[] = [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const fresh = (value: string | null): value is string => !!value && !seen.has(value) && !!seen.add(value);
    const emails = (c.emailAddresses ?? []).map((e) => e.email.trim().toLowerCase()).filter((e) => looksLikeEmail(e) && fresh(e));
    const phones = (c.phoneNumbers ?? []).map((p) => phoneForImport(p.number, dialCode)).filter(fresh);
    for (let i = 0; i < Math.max(emails.length, phones.length); i++) {
      items.push({ ref: String(items.length), ...(emails[i] ? { email: emails[i] } : {}), ...(phones[i] ? { phone: phones[i] } : {}) });
      names.push((c.displayName || `${c.givenName ?? ''} ${c.familyName ?? ''}`).trim());
    }
  }
  return { items, names };
}

export async function findMembers(raw: RawContact[]): Promise<KnownMember[]> {
  const { items, names } = matchItems(raw);
  const found = new Map<string, KnownMember>();
  for (let i = 0; i < Math.min(items.length, PER_CALL * MAX_CALLS); i += PER_CALL) {
    const key = newIdempotencyKey();
    const { matches } = await withRetries((timeoutMs) => coreApi.matchContacts(items.slice(i, i + PER_CALL), { idempotencyKey: key, timeoutMs }));
    for (const m of matches) if (!found.has(m.member_id)) found.set(m.member_id, { ...m, contactName: names[Number(m.ref)] ?? '' });
  }
  return [...found.values()].sort((a, b) => a.display_name.localeCompare(b.display_name));
}

// Ol-ga's server doesn't have this yet (405: the path exists for other calls).
export const matchingUnavailable = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405);
