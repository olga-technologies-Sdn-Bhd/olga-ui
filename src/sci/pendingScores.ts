import type { SciSummary } from '../api/types';
import { readCachedValue, savePendingSciVersion } from '../api/offlineCache';
import { isRecalculating } from './score';

type Scores = Pick<SciSummary, 'projection_status' | 'projection_version' | 'intent_status'>;
let pending: { memberId: string; version: number } | null = null;

// A 202 can precede activation. Keep the pre-save version across app restarts.
export function expectNewScores(memberId: string, versionBefore: number) {
  const version = pending?.memberId === memberId ? Math.max(pending.version, versionBefore) : versionBefore;
  pending = { memberId, version };
  return savePendingSciVersion(memberId, version);
}

export async function reconcilePendingScores(memberId: string, summary: Scores) {
  const before = pending;
  if (before?.memberId !== memberId) {
    const version = await readCachedValue<number | null>('sci-pending');
    if (pending !== before || typeof version !== 'number' || !Number.isSafeInteger(version)) return;
    pending = { memberId, version };
  }
  if (pending?.memberId === memberId && (summary.intent_status === 'MISSING' || summary.intent_status === 'FAILED'
      || summary.projection_status === 'FAILED'
      || (summary.projection_status === 'READY' && summary.projection_version > pending.version))) {
    pending = null;
    await savePendingSciVersion(memberId, null);
  }
}

export function isUpdatingScores(memberId: string | null | undefined, summary: Scores | null | undefined): boolean {
  if (summary?.intent_status === 'MISSING' || summary?.intent_status === 'FAILED' || summary?.projection_status === 'FAILED') return false;
  if (summary?.intent_status === 'PROCESSING' || isRecalculating(summary)) return true;
  if (!pending || pending.memberId !== memberId) return false;
  return !summary || !(summary.projection_version > pending.version);
}
