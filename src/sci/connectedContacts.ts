import { useMemo, useSyncExternalStore } from 'react';
import type { RawContact } from './contacts';

// Address books the member connected, for as long as the app stays open. Kept
// in memory only (never written to the phone or logged) and dropped at sign-out.
export type ContactSource = 'phone' | 'google';
type Connected = Partial<Record<ContactSource, RawContact[]>>;

let connected: Connected = {};
const listeners = new Set<() => void>();

function update(next: Connected) {
  connected = next;
  listeners.forEach((l) => l());
}

export const setConnectedContacts = (source: ContactSource, contacts: RawContact[]) => update({ ...connected, [source]: contacts });
export const clearConnectedContacts = () => update({});
export const dropConnectedContacts = (source: ContactSource) => {
  const rest = { ...connected };
  delete rest[source];
  update(rest);
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useConnectedContacts() {
  const sources = useSyncExternalStore(subscribe, () => connected);
  const all = useMemo(() => [...(sources.phone ?? []), ...(sources.google ?? [])], [sources]);
  return { sources, all };
}
