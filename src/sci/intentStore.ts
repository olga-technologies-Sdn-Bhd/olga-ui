import type { SavedIntentSet } from './intents';
import { makeMemberStore } from './memberStore';

// Offline fallback. A successful server read takes precedence.
const store = makeMemberStore<SavedIntentSet>('olga.business.intents');

export async function loadIntentSet(memberId: string, ventureId: string): Promise<SavedIntentSet | null> {
  const saved = await store.load(memberId);
  return saved?.venture_id === ventureId ? saved : null;
}

export const saveIntentSet = store.save;
export const removeIntentSet = store.remove;
