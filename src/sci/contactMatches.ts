import { ApiError, newIdempotencyKey, withRetries } from '../api/client';
import { coreApi } from '../api/core';
import type { ContactMatch, ContactMatchItem } from '../api/types';
import { guessDialCode, looksLikeEmail, phoneForImport, RawContact } from './contacts';

const PER_CALL = 500;
// Core allows 30 calls in 10 minutes.
const MAX_CALLS = 10;

export type KnownMember = ContactMatch & { contactName: string; fromPhoneContact: boolean };

// Keep every record sharing a number or email, including secondary entries.
// Only the normalized identifier and its reference leave the device.
export function matchItems(raw: RawContact[], dialCode = guessDialCode(raw)) {
  const items: ContactMatchItem[] = [];
  const records: RawContact[][] = [];
  const indices = new Map<string, number>();
  function add(contact: RawContact, kind: 'email' | 'phone', value: string) {
    let index = indices.get(value);
    if (index == null) {
      index = items.length;
      indices.set(value, index);
      items.push({ ref: String(index), [kind]: value });
      records.push([]);
    }
    records[index].push(contact);
  }
  for (const c of raw) {
    for (const entry of c.emailAddresses ?? []) {
      const email = entry.email.trim().toLowerCase();
      if (looksLikeEmail(email) && email.length <= 320) add(c, 'email', email);
    }
    for (const entry of c.phoneNumbers ?? []) {
      const phone = phoneForImport(entry.number, dialCode);
      if (phone) add(c, 'phone', phone);
    }
  }
  return { items, records };
}

type Result = { people: KnownMember[]; excluded: Set<string>; limited: boolean };
async function check(raw: RawContact[], dialCode: string): Promise<Result> {
  const { items, records } = matchItems(raw, dialCode);
  const found = new Map<string, KnownMember>();
  const excluded = new Set<string>();
  const limit = PER_CALL * MAX_CALLS;
  for (let i = 0; i < Math.min(items.length, limit); i += PER_CALL) {
    const key = newIdempotencyKey();
    const { matches, ineligible_refs } = await withRetries((timeoutMs) => coreApi.matchContacts(items.slice(i, i + PER_CALL), { idempotencyKey: key, timeoutMs }));
    if (!Array.isArray(ineligible_refs)) throw new Error('Contact eligibility unavailable');
    for (const ref of ineligible_refs) {
      for (const record of records[Number(ref)]) excluded.add(record.recordID);
    }
    for (const m of matches) {
      const c = records[Number(m.ref)][0];
      const contactName = (c.displayName || [c.givenName, c.familyName].filter(Boolean).join(' ')).trim();
      const fromPhoneContact = records[Number(m.ref)].some(r => !r.recordID.startsWith('google:'));
      if (!found.has(m.member_id) || fromPhoneContact) found.set(m.member_id, { ...m, contactName, fromPhoneContact });
    }
  }
  // Never offer a contact whose remaining identifiers were not checked.
  for (const group of records.slice(limit)) for (const c of group) excluded.add(c.recordID);
  return { people: [...found.values()].sort((a, b) => a.display_name.localeCompare(b.display_name)), excluded, limited: items.length > limit };
}

// Reuse the same lookup when moving from People you may know to invitations.
const checks = new WeakMap<RawContact[], { code: string; expires: number; result: Promise<Result> }>();
export function checkContacts(raw: RawContact[], code = guessDialCode(raw), refresh = false) {
  const cached = checks.get(raw);
  if (!refresh && cached?.code === code && cached.expires > Date.now()) return cached.result;
  const result = check(raw, code);
  checks.set(raw, { code, expires: Date.now() + 60000, result });
  result.catch(() => { if (checks.get(raw)?.result === result) checks.delete(raw); });
  return result;
}

export async function findMembers(raw: RawContact[]) {
  return (await checkContacts(raw)).people;
}

export const matchingUnavailable = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405);
