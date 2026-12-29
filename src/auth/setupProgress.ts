import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';

const service = (id: string) => keychainService('olga.setup.v1.' + id);
let writes = Promise.resolve();

export async function loadSetup<T>(id: string): Promise<T | undefined> {
  await writes;
  const read = () => Keychain.getGenericPassword({ service: service(id) });
  // A transient Keychain failure must not look like a completed signup.
  const record = await read().catch(read);
  return record ? JSON.parse(record.password) as T : undefined;
}

// Only a new signup marks setup as required. Older drafts are voluntary edits.
export type SetupMarker = { required?: boolean; contacts?: boolean };

export async function requiresSetup(id: string, newSignup = false) {
  const saved = await loadSetup<SetupMarker>(id);
  if (typeof saved?.required === 'boolean') return saved.required;
  if (!newSignup) return false;
  await saveSetup(id, { required: true });
  return true;
}

export function pauseSetup(id: string, progress: object) {
  return saveSetup(id, { ...progress, required: false });
}

export function saveSetup(id: string, state: object) {
  const payload = JSON.stringify(state);
  const save = writes.then(async () => {
    const result = await Keychain.setGenericPassword('setup', payload, {
      service: service(id), accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    if (!result) throw new Error('Could not save setup progress');
  });
  writes = save.catch(() => undefined);
  return save;
}

export function removeSetup(id: string) {
  const clear = writes.then(async () => {
    const remove = () => Keychain.resetGenericPassword({ service: service(id) });
    await remove().catch(remove);
  });
  writes = clear.catch(() => undefined);
  return clear;
}
