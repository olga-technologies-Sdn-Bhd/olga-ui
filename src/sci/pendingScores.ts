import type { SciSummary } from '../api/types';
import { isRecalculating } from './score';

// Saving an intent is answered with 202: the work is only queued, so for a
// moment the summary can still be the old one, marked READY. The version from
// before the save is kept, and scores count as updating until a newer one.
let pending: { memberId: string; version: number } | null = null;

export function expectNewScores(memberId: string, versionBefore: number): void {
  pending = { memberId, version: versionBefore };
}

type Scores = Pick<SciSummary, 'projection_status' | 'projection_version'> | null | undefined;

export function isUpdatingScores(memberId: string | null | undefined, summary: Scores): boolean {
  if (isRecalculating(summary)) return true;
  if (!pending || pending.memberId !== memberId) return false;
  return !summary || !(summary.projection_version > pending.version);
}
