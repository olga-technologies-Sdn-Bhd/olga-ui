import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';
import { ApiError, getMemberId, REQUEST_CANCELLED } from './client';

// Offline first: what the member has already seen is kept on the phone and
// shown when there's no network, then refreshed as soon as Ol-ga answers.
//
// Stored encrypted (Android Keystore / iOS Keychain, this device only, while
// unlocked), per environment and per member. Only the member's own data and
// what the app already shows them: no tokens, no contact details of others,
// no location. Entries expire after MAX_AGE_MS and are deleted on sign-out.

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Every cached read, so sign-out can delete them all.
export const CACHED = ['events', 'event-history', 'profile', 'connections', 'meetings', 'commits-in', 'commits-out', 'attendees', 'conversations', 'sci-pending', 'live-event', 'live-anywhere'] as const;
export type CachedName = (typeof CACHED)[number];

type Entry<T> = { savedAt: number; key: string; value: T };

const service = (memberId: string, name: CachedName) => keychainService(`olga.cache.${memberId}.${name}`);
const generations = new Map<string, number>();
const writes = new Map<string, Promise<unknown>>();

function serialize(memberId: string, operation: () => Promise<unknown>) {
  const next = (writes.get(memberId) ?? Promise.resolve()).then(operation);
  const settled = next.catch(() => {});
  writes.set(memberId, settled);
  void settled.then(() => {
    if (writes.get(memberId) === settled) writes.delete(memberId);
  });
  return settled;
}

async function read<T>(memberId: string, name: CachedName, key: string): Promise<T | undefined> {
  try {
    const stored = await Keychain.getGenericPassword({ service: service(memberId, name) });
    if (!stored) return undefined;
    const entry = JSON.parse(stored.password) as Entry<T>;
    if (entry.key !== key || Date.now() - entry.savedAt > MAX_AGE_MS) return undefined;
    return entry.value;
  } catch {
    return undefined;
  }
}

function write<T>(memberId: string, generation: number | undefined, name: CachedName, key: string, value: T) {
  const entry: Entry<T> = { savedAt: Date.now(), key, value };
  return serialize(memberId, async () => {
    if (generations.get(memberId) !== generation || getMemberId() !== memberId) return;
    await Keychain.setGenericPassword(name, JSON.stringify(entry), {
      service: service(memberId, name),
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  });
}

// No network or a timeout: worth falling back to what's on the phone. A real
// answer from Ol-ga (an error included) never is.
export const isOffline = (e: unknown) => e instanceof ApiError && e.status === 0 && e.code !== REQUEST_CANCELLED;

// Runs fetch; keeps a good answer; with no network, answers from the phone
// (key tells apart, say, two events' attendee lists: only the latest is kept).
export async function cached<T>(name: CachedName, fetch: () => Promise<T>, key: string = name): Promise<T> {
  return (await cachedWithStatus(name, fetch, key)).value;
}

export async function cachedWithStatus<T>(name: CachedName, fetch: () => Promise<T>, key: string = name): Promise<{ value: T; fromCache: boolean }> {
  const memberId = getMemberId();
  const generation = memberId ? generations.get(memberId) : undefined;
  const sameSession = () => getMemberId() === memberId && (!memberId || generations.get(memberId) === generation);
  try {
    const value = await fetch();
    if (!sameSession()) throw new ApiError(0, REQUEST_CANCELLED, 'Member session changed');
    if (memberId) write(memberId, generation, name, key, value);
    return { value, fromCache: false };
  } catch (e) {
    if (memberId && sameSession() && isOffline(e)) {
      const saved = await read<T>(memberId, name, key);
      if (saved !== undefined && sameSession()) return { value: saved, fromCache: true };
    }
    throw e;
  }
}

export async function readCachedValue<T>(name: CachedName): Promise<T | undefined> {
  const memberId = getMemberId();
  if (!memberId) return undefined;
  const generation = generations.get(memberId);
  const value = await read<T>(memberId, name, name);
  return getMemberId() === memberId && generations.get(memberId) === generation ? value : undefined;
}

export function saveLiveReminder(memberId: string, name: 'live-event' | 'live-anywhere',
  value: import('../reminders/liveExpiry').LiveReminder | null) {
  return write(memberId, generations.get(memberId), name, name, value);
}

export async function savePendingSciVersion(memberId: string, version: number | null) {
  if (getMemberId() === memberId) {
    await write(memberId, generations.get(memberId), 'sci-pending', 'sci-pending', version);
  }
}

export async function clearCache(memberId: string) {
  generations.set(memberId, (generations.get(memberId) ?? 0) + 1);
  await serialize(memberId, () =>
    Promise.all(CACHED.map((name) => Keychain.resetGenericPassword({ service: service(memberId, name) }).catch(() => false)))
  );
}
