import { useCallback, useState } from 'react';
import type { SciSummary } from '../api/types';
import { isUpdatingScores } from './pendingScores';

// Track progress separately from the numbers on screen so a partial projection
// cannot make the member's SCI jump down and back up during recalculation.
export function useSciSummaryState(memberId: string | null | undefined) {
  const [state, setState] = useState<{ memberId: typeof memberId; latest: SciSummary; displayed: SciSummary } | null>(null);
  const acceptSummary = useCallback((next: SciSummary) => {
    setState(previous => {
      // A focus refresh and a polling request can finish out of order.
      if (previous && previous.memberId === memberId
          && (next.projection_version < previous.latest.projection_version
              || (next.projection_version === previous.latest.projection_version
                  && Date.parse(next.as_of) < Date.parse(previous.latest.as_of)))) return previous;
      return {
        memberId,
        latest: next,
        displayed: previous && previous.memberId === memberId && next.published_projection_version == null
            && isUpdatingScores(memberId, next) ? previous.displayed : next,
      };
    });
  }, [memberId]);
  return {
    summary: state?.memberId === memberId ? state?.latest ?? null : null,
    displayedSummary: state?.memberId === memberId ? state?.displayed ?? null : null,
    acceptSummary,
  };
}
