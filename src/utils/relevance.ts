// Display only: server scores, ranking, and thresholds are unchanged.
export const RELEVANCE_EXPLANATION = 'Relevance compares your intent with what this person offers. It is an estimate for ranking people, not a chance of success.';
export function relevanceLabel(score: number) {
  return Number.isFinite(score) ? Math.round(Math.max(0, Math.min(1, score)) * 100) + '% relevance' : 'Relevance unavailable';
}

export function matchingProgressMessage(elapsedMs: number) {
  if (elapsedMs >= 45000) return 'Matching is delayed. This does not mean there are no matches.';
  if (elapsedMs >= 15000) return 'Still searching. Matching is taking longer than usual.';
  return 'Finding relevant people…';
}
