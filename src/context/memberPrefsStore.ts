import * as Keychain from 'react-native-keychain';
import type { MemberPrefs } from './PrefsContext';

// Keep the existing shared Keychain entry. Serialize read-modify-write operations
// so saving another member's settings cannot restore an erased member's notes.
const SERVICE = 'olga.prefs';
type Stored = Record<string, Partial<MemberPrefs>>;
let pending = Promise.resolve();
const removed = new Set<string>();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

async function read(): Promise<Stored> {
  const entry = await Keychain.getGenericPassword({ service: SERVICE });
  if (!entry) return {};
  const data = JSON.parse(entry.password);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid preferences');
  return data;
}

async function write(data: Stored) {
  if (!Object.keys(data).length) {
    const cleared = await Keychain.resetGenericPassword({ service: SERVICE });
    if (!cleared) throw new Error('Could not clear preferences');
    return;
  }
  const saved = await Keychain.setGenericPassword(SERVICE, JSON.stringify(data), {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  if (!saved) throw new Error('Could not save preferences');
}

export function loadMemberPrefs(id: string) {
  return serialize(async () => {
    const data = await read();
    return removed.has(id) ? undefined : data[id];
  });
}

export function saveMemberPrefs(id: string, prefs: MemberPrefs) {
  return serialize(async () => {
    if (removed.has(id)) return;
    const data = await read();
    if (!removed.has(id)) await write({ ...data, [id]: prefs });
  });
}

export function removeMemberPrefs(id: string) {
  // Ignore delayed callbacks from screens that are still unmounting.
  removed.add(id);
  const erase = async () => {
    const data = await read();
    if (!Object.prototype.hasOwnProperty.call(data, id)) return;
    delete data[id];
    await write(data);
  };
  // Retry a transient Keychain failure with a fresh read, never a cached snapshot.
  return serialize(erase).catch(() => serialize(erase));
}
