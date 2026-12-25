import { makeMemberStore } from './memberStore';
import { getMemberId, imageHeaders } from '../api/client';
import { clearConnectedContacts, connectedContactSources, dropGoogleAccount, dropPhoneContacts, setGoogleContacts, setPhoneContacts } from './connectedContacts';
import { hasContactsAccess, readDeviceContacts } from './deviceContacts';
import { disconnectGoogle, rereadGoogleContacts } from './googleContacts';
import type { RawContact } from './contacts';

// Which address books the member connected, per member, in the Keychain. Only
// the choice and, per Google account, its email and refresh token are kept:
// the contacts themselves are read again each time and stay in memory
// (connectedContacts.ts).
type GoogleAccount = { email: string; renewal: string };
type Sources = { phone?: boolean; google?: GoogleAccount[] };
const store = makeMemberStore<Sources>('olga.contact.sources');

// One change at a time, so two saves can't overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
function change(memberId: string, edit: (s: Sources) => Sources) {
  const next = queue.then(async () => store.save(memberId, edit((await store.load(memberId)) ?? {})));
  queue = next.catch(() => undefined);
  return next;
}

const accounts = (s: Sources) => (Array.isArray(s.google) ? s.google : []);

// Export only from address books this member already connected. Never upload
// the original identifiers (Core deliberately stores only their lookup hashes).
export async function readContactSourcesForExport(memberId: string): Promise<RawContact[]> {
  const session = imageHeaders().Authorization;
  const isCurrent = () => getMemberId() === memberId && imageHeaders().Authorization === session;
  if (!session || !isCurrent()) return [];
  const saved = (await store.load(memberId)) ?? {};
  if (!isCurrent()) return [];
  const connected = connectedContactSources();
  const cached = [
    ...(saved.phone ? connected.phone ?? [] : []),
    ...accounts(saved).flatMap((account) => connected.google?.[account.email] ?? []),
  ];
  const jobs: Promise<RawContact[]>[] = [];
  if (saved.phone && !connected.phone) jobs.push((async () => {
    if (!await hasContactsAccess()) return [];
    const contacts = await readDeviceContacts();
    if (!isCurrent()) return [];
    setPhoneContacts(contacts);
    return contacts;
  })());
  for (const account of accounts(saved)) {
    if (connected.google?.[account.email]) continue;
    jobs.push((async () => {
      const read = await rereadGoogleContacts(account.renewal, account.email);
      if (!read || !isCurrent()) return [];
      setGoogleContacts(account.email, read.contacts);
      if (read.renewal && read.renewal !== account.renewal) {
        await change(memberId, (s) => ({ ...s, google: accounts(s).map((a) => a.email === account.email && a.renewal === account.renewal ? { ...a, renewal: read.renewal! } : a) }));
      }
      return read.contacts;
    })());
  }
  // An unavailable address book must not prevent exporting the server's data.
  if (!jobs.length) return cached;
  const available = [...cached];
  const completed = Promise.allSettled(jobs.map(async (job) => {
    for (const contact of await job) available.push(contact);
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([completed, new Promise<void>((resolve) => { timer = setTimeout(resolve, 15_000); })]);
    return [...available];
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export const rememberPhone = (memberId: string) => change(memberId, (s) => ({ ...s, phone: true }));

export const rememberGoogle = (memberId: string, account: GoogleAccount) =>
  change(memberId, (s) => ({ ...s, google: [...accounts(s).filter((a) => a.email !== account.email), account] }));

export async function forgetPhone(memberId: string) {
  dropPhoneContacts();
  await change(memberId, (s) => ({ ...s, phone: false }));
}

export async function forgetGoogle(memberId: string, email: string) {
  dropGoogleAccount(email);
  await change(memberId, (s) => {
    accounts(s).filter((a) => a.email === email).forEach((a) => disconnectGoogle(a.renewal));
    return { ...s, google: accounts(s).filter((a) => a.email !== email) };
  });
}

// Reads again what the member connected before; a source that can't be read
// any more (permission off, Google access revoked) is forgotten quietly.
export async function reconnectSources(memberId: string, have: { phone: boolean; googleAccounts: string[] }) {
  const saved = (await store.load(memberId)) ?? {};
  const jobs: Promise<unknown>[] = [];
  if (saved.phone && !have.phone)
    jobs.push(
      (async () => {
        if (await hasContactsAccess()) setPhoneContacts(await readDeviceContacts());
        else await forgetPhone(memberId);
      })(),
    );
  for (const account of accounts(saved)) {
    if (have.googleAccounts.includes(account.email)) continue;
    jobs.push(
      (async () => {
        const read = await rereadGoogleContacts(account.renewal, account.email);
        if (!read) return forgetGoogle(memberId, account.email);
        setGoogleContacts(account.email, read.contacts);
        if (read.renewal && read.renewal !== account.renewal) await rememberGoogle(memberId, { email: account.email, renewal: read.renewal });
      })(),
    );
  }
  await Promise.allSettled(jobs);
}

// At sign-out: nothing of the member's address books stays on the phone.
export async function forgetAllSources(memberId: string) {
  clearConnectedContacts();
  const next = queue.then(async () => {
    const saved = await store.load(memberId).catch(() => null);
    if (saved) accounts(saved).forEach((a) => disconnectGoogle(a.renewal));
    await store.remove(memberId).catch(() => undefined);
    clearConnectedContacts();
  });
  queue = next.catch(() => undefined);
  await next;
}
