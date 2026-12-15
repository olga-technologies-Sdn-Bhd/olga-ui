import { makeMemberStore } from './memberStore';
import { clearConnectedContacts, dropConnectedContacts, setConnectedContacts, type ContactSource } from './connectedContacts';
import { hasContactsAccess, readDeviceContacts } from './deviceContacts';
import { disconnectGoogle, rereadGoogleContacts } from './googleContacts';

// Which address books the member connected, per member, in the Keychain. Only
// the choice and Google's refresh token are kept: the contacts themselves are
// read again each time and stay in memory (connectedContacts.ts).
type Sources = { phone?: boolean; google?: string };
const store = makeMemberStore<Sources>('olga.contact.sources');

export async function rememberSource(memberId: string, source: ContactSource, renewal?: string | null) {
  const current = (await store.load(memberId)) ?? {};
  await store.save(memberId, { ...current, ...(source === 'phone' ? { phone: true } : renewal ? { google: renewal } : {}) });
}

export async function forgetSource(memberId: string, source: ContactSource) {
  const current = (await store.load(memberId)) ?? {};
  if (source === 'google' && current.google) disconnectGoogle(current.google);
  const rest = { ...current };
  delete rest[source];
  await store.save(memberId, rest);
  dropConnectedContacts(source);
}

// Reads again what the member connected before; a source that can't be read
// any more (permission off, Google access revoked) is forgotten quietly.
export async function reconnectSources(memberId: string, skip: Partial<Record<ContactSource, unknown>>) {
  const saved = await store.load(memberId);
  if (!saved) return;
  const jobs: Promise<void>[] = [];
  if (saved.phone && !skip.phone)
    jobs.push(
      (async () => {
        if (await hasContactsAccess()) setConnectedContacts('phone', await readDeviceContacts());
        else await forgetSource(memberId, 'phone');
      })(),
    );
  if (saved.google && !skip.google)
    jobs.push(
      (async () => {
        const read = await rereadGoogleContacts(saved.google!);
        if (!read) return forgetSource(memberId, 'google');
        setConnectedContacts('google', read.contacts);
        if (read.renewal !== saved.google) await rememberSource(memberId, 'google', read.renewal);
      })(),
    );
  await Promise.allSettled(jobs);
}

// At sign-out: nothing of the member's address books stays on the phone.
export async function forgetAllSources(memberId: string) {
  const saved = await store.load(memberId);
  if (saved?.google) disconnectGoogle(saved.google);
  await store.remove(memberId).catch(() => undefined);
  clearConnectedContacts();
}
