import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';
import { EMPTY_STORE, isPhoneKey, MemberStore } from './memberSession';

export type { MemberStore, StoredMember } from './memberSession';
export { normalizeEmail } from './memberSession';

// Keychain persistence for the member store. The decisions about what goes in
// it live in memberSession.ts (pure, unit-tested).
const SERVICE = keychainService('olga.members');

export async function loadMemberStore(): Promise<MemberStore> {
  try {
    const result = await Keychain.getGenericPassword({ service: SERVICE });
    if (!result) return EMPTY_STORE;
    const store = { ...EMPTY_STORE, ...(JSON.parse(result.password) as MemberStore) };
    // Older records cached registrations on device (registered_event_ids);
    // the server's is_registered replaced that, so drop the field.
    // Before identity proofs were tracked, conflict recovery could cache an
    // unrelated member under the email entered during sign-in. Re-resolve
    // those legacy entries using the verified identity before trusting them.
    for (const [key, member] of Object.entries(store.members)) {
      if (member.social ? key !== `social:${member.member_id}` : isPhoneKey(key) ? member.phone_verified !== true : member.email_verified !== true) {
        delete store.members[key];
        if (store.current === key) store.current = null;
        continue;
      }
      delete (member as { registered_event_ids?: unknown }).registered_event_ids;
    }
    return store;
  } catch {
    return EMPTY_STORE;
  }
}

export async function saveMemberStore(store: MemberStore) {
  await Keychain.setGenericPassword(SERVICE, JSON.stringify(store), {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}
