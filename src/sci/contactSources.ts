import { makeMemberStore } from './memberStore';
import { clearConnectedContacts, dropGoogleAccount, dropPhoneContacts, setGoogleContacts, setPhoneContacts } from './connectedContacts';
import { hasContactsAccess, readDeviceContacts } from './deviceContacts';
import { disconnectGoogle, rereadGoogleContacts } from './googleContacts';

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
  const saved = await store.load(memberId);
  if (saved) accounts(saved).forEach((a) => disconnectGoogle(a.renewal));
  await store.remove(memberId).catch(() => undefined);
  clearConnectedContacts();
}
