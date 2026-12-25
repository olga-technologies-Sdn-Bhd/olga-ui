import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';

const service = (id: string) => keychainService('olga.setup.v1.' + id);
let writes = Promise.resolve();

export async function loadSetup<T>(id: string): Promise<T | undefined> {
  await writes;
  try {
    const record = await Keychain.getGenericPassword({ service: service(id) });
    return record ? JSON.parse(record.password) as T : undefined;
  } catch { return undefined; }
}

export function saveSetup(id: string, state: object) {
  const payload = JSON.stringify(state);
  writes = writes.then(async () => {
    await Keychain.setGenericPassword('setup', payload, {
      service: service(id), accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }).catch(() => undefined);
  return writes;
}

export function removeSetup(id: string) {
  const clear = writes.then(async () => { await Keychain.resetGenericPassword({ service: service(id) }); });
  writes = clear.catch(() => undefined);
  return clear;
}
