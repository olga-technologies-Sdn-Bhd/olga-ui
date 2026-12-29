import { useMemo, useSyncExternalStore } from 'react';
import type { RawContact } from './contacts';

// Address books the member connected, for as long as the app stays open. Kept
// in memory only (never written to the phone or logged) and dropped at sign-out.
// Google is per account (its email), as more than one can be connected.
export type ContactSource = 'phone' | 'google';
type Connected = { phone?: RawContact[]; google?: Record<string, RawContact[]> };

let connected: Connected = {};
const books = new WeakMap<Connected, RawContact[]>();
export const connectedContactSources = () => connected;
const listeners = new Set<() => void>();

function update(next: Connected) {
  connected = next;
  listeners.forEach((l) => l());
}

export const setPhoneContacts = (contacts: RawContact[]) => update({ ...connected, phone: contacts });
export const setGoogleContacts = (account: string, contacts: RawContact[]) =>
  update({ ...connected, google: { ...connected.google, [account]: contacts } });
export const clearConnectedContacts = () => update({});
export const dropPhoneContacts = () => update({ ...connected, phone: undefined });
export const dropGoogleAccount = (account: string) => {
  const google = { ...connected.google };
  delete google[account];
  update({ ...connected, google });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useConnectedContacts() {
  const state = useSyncExternalStore(subscribe, () => connected);
  return useMemo(() => {
    const googleAccounts = Object.keys(state.google ?? {});
    const google = googleAccounts.flatMap((a) => state.google![a]);
    const all = books.get(state) ?? [...(state.phone ?? []), ...google];
    books.set(state, all);
    return { phone: state.phone, googleAccounts, google, all };
  }, [state]);
}
