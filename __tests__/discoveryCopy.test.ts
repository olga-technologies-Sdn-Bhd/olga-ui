import { relevanceLabel, matchingProgressMessage } from '../src/utils/relevance';

it('labels scores as relevance without changing their numeric scale', () => {
  expect(relevanceLabel(0.92)).toBe('92% relevance');
  expect(relevanceLabel(NaN)).toBe('Relevance unavailable');
});
it('distinguishes a delayed search from an empty result', () => {
  expect(matchingProgressMessage(0)).toContain('Finding');
  expect(matchingProgressMessage(20000)).toContain('Still searching');
  expect(matchingProgressMessage(50000)).toContain('does not mean there are no matches');
});
