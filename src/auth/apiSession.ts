import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';

export type SessionCredentials = { member_id: string; session_token?: string; session_expires_at?: string };
type Session = { memberId: string; token: string; expiresAt: string };
const SERVICE = keychainService('olga.api-session');
let session: Session | null = null;
let revision = 0;
export const apiSessionRevision = () => revision;
export function invalidateApiSessionRequests() { revision += 1; }
let writes: Promise<unknown> = Promise.resolve();
let rejected: (() => void) | null = null;
const write = (operation: () => Promise<unknown>) => {
  const next = writes.then(operation, operation);
  writes = next.catch(() => undefined);
  return next;
};
export const getApiSessionToken = () => session?.token ?? null;
export const getApiSessionMemberId = () => session?.memberId ?? null;
export const hasApiSession = () => Boolean(session && Date.parse(session.expiresAt) > Date.now());
export function onApiSessionRejected(callback: (() => void) | null) { rejected = callback; }
export async function clearApiSession() {
  invalidateApiSessionRequests();
  session = null;
  await write(() => Keychain.resetGenericPassword({ service: SERVICE }));
}
export async function restoreApiSession() {
  const expectedRevision = revision;
  try {
    const saved = await Keychain.getGenericPassword({ service: SERVICE });
    if (revision !== expectedRevision) return;
    const value: Session | null = saved ? JSON.parse(saved.password) : null;
    if (value && typeof value.token === 'string' && /^olg_[0-9a-f]{64}$/.test(value.token)
      && typeof value.memberId === 'string' && Date.parse(value.expiresAt) > Date.now()) {
      session = value;
      return;
    }
  } catch { /* Invalid or inaccessible credentials require sign-in. */ }
  if (revision === expectedRevision) await clearApiSession().catch(() => undefined);
}
export async function acceptMemberSession<T extends SessionCredentials>(response: T, expectedRevision = revision): Promise<T> {
  const checkCurrent = () => { if (revision !== expectedRevision) throw new Error('Sign-in was cancelled. Please try again.'); };
  checkCurrent();
  if (!response.session_token || !/^olg_[0-9a-f]{64}$/.test(response.session_token)
    || !response.session_expires_at || !(Date.parse(response.session_expires_at) > Date.now())) {
    throw new Error('The API did not return a valid member session. Please sign in again.');
  }
  const next: Session = { memberId: response.member_id, token: response.session_token, expiresAt: response.session_expires_at };
  await write(async () => {
    checkCurrent();
    await Keychain.setGenericPassword(SERVICE, JSON.stringify(next), {
      service: SERVICE, accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    checkCurrent();
    session = next;
  });
  return response;
}
export async function rejectApiSession(token: string) {
  if (session?.token !== token) return; // An old request cannot sign out a newly established session.
  try { await clearApiSession(); }
  finally { if (session === null) rejected?.(); }
}
