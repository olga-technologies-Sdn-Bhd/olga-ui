import { ApiError, NETWORK_ERROR } from '../src/api/client';
import type { PrimaryIntentPreview, SciContact } from '../src/api/types';
import { sciContactTag } from '../src/sci/layers';
import { businessesFrom, chooseBusiness } from '../src/sci/business';
import { buildIntentSet, cleanIntentText, cleanTags, expiresAt, INTENT_TEXT_MAX, intentProblem, MAX_TAGS, previewProblem } from '../src/sci/intents';
import { intentLengthMessage, profileOfferText } from '../src/utils/intentText';
import {
  appendPage,
  bandLabel,
  countOrNull,
  displayScore,
  formatCount,
  humanize,
  isHistory,
  isRecalculating,
  lifecycleLabel,
  reachOutName,
  readSciPages,
} from '../src/sci/score';

const contact = (id: string, over: Partial<SciContact> = {}): SciContact => ({
  link_id: id,
  label: id,
  lifecycle_state: 'CONNECTED',
  score: 50,
  band: 'NETWORK',
  is_estimated: false,
  counts_in_sci: true,
  counts_in_potential: false,
  projection_state: 'READY',
  outcome_points: 0,
  tie_strength: 0,
  projection_version: 1,
  as_of: '2026-11-22T10:00:00Z',
  ...over,
});

describe('score', () => {
  it('keeps estimates visible and follows the server membership flag', () => {
    const estimated = contact('estimate', { score: 53, is_estimated: true, counts_in_sci: true });
    expect(sciContactTag(estimated)).toBe('Connected · Estimated');
    expect(sciContactTag({ ...estimated, layer_code: 'ACTIVE_NETWORK' })).toContain('Estimated');
    expect(sciContactTag({ ...estimated, counts_in_sci: false })).toBe('Estimated');
    expect(sciContactTag({ ...estimated, is_estimated: false })).not.toContain('Estimated');
  });

  it('rounds the server score to a whole number and copes with none', () => {
    expect(displayScore(81.6)).toBe(82);
    expect(displayScore(30)).toBe(30);
    expect(displayScore(null)).toBeNull();
    expect(displayScore(undefined)).toBeNull();
    expect(displayScore(Number.NaN)).toBeNull();
  });

  it('words the server band and never works one out', () => {
    expect(bandLabel('REPOSITORY')).toBe('Repository');
    expect(bandLabel('WAITLIST')).toBe('Highly matched');
    expect(bandLabel('NETWORK')).toBe('High match');
    expect(bandLabel('SOMETHING_NEW')).toBeNull();
  });

  it('words lifecycle states, and unknown ones without crashing', () => {
    expect(lifecycleLabel('REQUEST_PENDING')).toBe('Request pending');
    expect(lifecycleLabel('CONNECTED')).toBe('Connected');
    expect(lifecycleLabel('SOMETHING_NEW')).toBe('Something new');
    expect(humanize('')).toBe('');
  });

  it('treats removed and frozen people as history', () => {
    expect(isHistory(contact('a'))).toBe(false);
    expect(isHistory(contact('a', { lifecycle_state: 'REMOVED' }))).toBe(true);
    expect(isHistory(contact('a', { frozen_at: '2026-11-01T00:00:00Z' }))).toBe(true);
  });

  it('shows big counts in full', () => {
    expect(formatCount(1742)).toBe('1,742');
    expect(formatCount(2600)).toBe('2,600');
  });

  it('is recalculating until the server says READY', () => {
    expect(isRecalculating(null)).toBe(false);
    expect(isRecalculating({ projection_status: 'READY' })).toBe(false);
    expect(isRecalculating({ projection_status: 'RECALCULATING' })).toBe(true);
  });

  it('reads a count only when it is a number', () => {
    expect(countOrNull(12)).toBe(12);
    expect(countOrNull(undefined)).toBeNull();
    expect(countOrNull('12')).toBeNull();
    expect(countOrNull(null)).toBeNull();
  });
});

describe('SCI pages', () => {
  it('adds new people at the end and never shows one twice', () => {
    const next = appendPage([contact('a'), contact('b')], [contact('b', { score: 90 }), contact('c')]);
    expect(next.map((c) => c.link_id)).toEqual(['a', 'b', 'c']);
    expect(next[1].score).toBe(90);
  });

  it('reads beyond 500 contacts and discards deleted rows on refresh', async () => {
    const people = await readSciPages(async cursor => {
      const start = Number(cursor);
      return { items: Array.from({ length: 100 }, (_, i) => contact(String(start + i))),
        next_cursor: start < 500 ? String(start + 100) : null };
    }, () => true);
    expect(people).toHaveLength(600);
    expect(await readSciPages(async () => ({ items: [] }), () => true)).toEqual([]);
    await expect(readSciPages(async () => ({ items: [], next_cursor: 'a' }), () => true))
      .rejects.toThrow('Repeated SCI cursor');
  });

  it('names a reach-out person from the contact list, else generically', () => {
    expect(reachOutName({ link_id: 'a' }, [contact('a', { label: 'Priya' })])).toBe('Priya');
    expect(reachOutName({ link_id: 'x' }, [contact('a')])).toBe('Someone you know');
  });
});

describe('primary intent', () => {
  const preview: PrimaryIntentPreview = {
    canonical_tags: ['malaysia', 'manufacturing'],
    tag_fingerprint: 'f'.repeat(64),
    previewed_at: '2026-11-22T10:00:00Z',
    preview_text: 'You offer: ...',
  };

  it('cleans the text and enforces the 50–1,000 limits', () => {
    expect(cleanIntentText('  We   sell   packaging for regional manufacturers and retailers. ')).toBe('We sell packaging for regional manufacturers and retailers.');
    expect(cleanIntentText('a'.repeat(49))).toBeNull();
    expect(cleanIntentText('  ' + 'a'.repeat(50) + '  ')).toHaveLength(50);
    expect(cleanIntentText('Hi' + ' '.repeat(100) + 'there')).toBeNull();
    expect(cleanIntentText('a'.repeat(25) + '\n\t' + 'b'.repeat(24))).toHaveLength(50);
    expect(cleanIntentText('   ')).toBeNull();
    expect(cleanIntentText('a'.repeat(INTENT_TEXT_MAX))).toHaveLength(INTENT_TEXT_MAX);
    expect(cleanIntentText('a'.repeat(INTENT_TEXT_MAX + 1))).toBeNull();
  });

  it('reports the remaining or excess characters', () => {
    expect(intentLengthMessage('a'.repeat(49))).toMatch(/Add 1 more character/);
    expect(intentLengthMessage('a'.repeat(1001))).toMatch(/Remove 1 character/);
  });

  it('uses a valid profile offer without truncating the description', () => {
    const summary = 'We help regional manufacturers reduce operational costs through automation.';
    expect(profileOfferText('Consultant', summary)).toBe(`Consultant. ${summary}`);
    expect(profileOfferText('Consultant', 'a'.repeat(1000))).toHaveLength(1000);
    expect(profileOfferText('Consultant', 'Hi')).toBeNull();
    expect(profileOfferText('Consultant', 'a'.repeat(1001))).toBeNull();
  });

  it('cleans tags: no blanks, no repeats in any case, at most 50', () => {
    expect(cleanTags([' Malaysia ', 'malaysia', '', '  ', 'Manufacturing'])).toEqual(['Malaysia', 'Manufacturing']);
    expect(cleanTags(Array.from({ length: 60 }, (_, i) => `tag${i}`))).toHaveLength(MAX_TAGS);
    expect(cleanTags(['x'.repeat(100)])[0]).toHaveLength(64);
  });

  it('uses the permanent goal expiry independently of session duration', () => {
    expect(expiresAt(Date.UTC(2026, 10, 22, 10, 0, 0, 123))).toBe('9999-12-31T00:00:00Z');
  });

  it('saves exactly what was previewed, with tags in structured_intent', () => {
    const set = buildIntentSet('venture_x', 'offer', 'want', preview, Date.UTC(2026, 10, 22, 10, 0, 0));
    expect(set.structured_intent).toEqual({ tags: preview.canonical_tags });
    expect(set.tags).toEqual(preview.canonical_tags);
    expect(set.tag_fingerprint).toBe(preview.tag_fingerprint);
    expect(set.previewed_at).toBe(preview.previewed_at);
    expect(set.expires_at).toBe('9999-12-31T00:00:00Z');
    expect(set.intent_set_id).toMatch(/^intentset_/);
  });

  it('makes new set, offer and want IDs for every save', () => {
    const a = buildIntentSet('v', 'o', 'w', preview);
    const b = buildIntentSet('v', 'o', 'w', preview);
    expect(a.intent_set_id).toMatch(/^intentset_/);
    expect(a.offer_intent_id).toMatch(/^intent_offer_/);
    expect(a.want_intent_id).toMatch(/^intent_want_/);
    expect(a.intent_set_id).not.toBe(b.intent_set_id);
    expect(a.offer_intent_id).not.toBe(b.offer_intent_id);
    expect(a.want_intent_id).not.toBe(b.want_intent_id);
  });

  it('tells the member the current intent is kept when the tags changed too recently', () => {
    expect(intentProblem(new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'x'))).toMatch(/current offer and want are unchanged/);
  });

  it('does not blame the tags for any other 409', () => {
    const problem = intentProblem(new ApiError(409, 'VENTURE_INTENT_BIND_FAILED', 'secret'));
    expect(problem).not.toMatch(/tags|24 hours|secret/);
  });

  it('words other problems without repeating the server', () => {
    expect(intentProblem(new ApiError(400, 'X', 'secret'))).toBe('Please check what you wrote and try again.');
    expect(intentProblem(new ApiError(0, NETWORK_ERROR, 'x'))).toMatch(/reach Ol-ga/);
    expect(intentProblem(new ApiError(500, 'X', 'secret detail'))).not.toMatch(/secret/);
    expect(previewProblem(new ApiError(400, 'X', 'secret'))).not.toMatch(/secret/);
  });
});

describe('businesses from Core', () => {
  it('reads a bare list or an items list, and skips ones that are not active', () => {
    const rows = [
      { venture_id: 'v1', name: 'One', status: 'ACTIVE' },
      { venture_id: 'v2', name: 'Two', status: 'ARCHIVED' },
      { venture_id: '', name: 'No id' },
      'junk',
    ];
    expect(businessesFrom(rows)).toEqual([{ venture_id: 'v1', name: 'One' }]);
    expect(businessesFrom({ items: rows })).toEqual([{ venture_id: 'v1', name: 'One' }]);
    expect(businessesFrom(null)).toEqual([]);
    expect(businessesFrom({ nope: 1 })).toEqual([]);
  });

  it('keeps the saved business when Core still has it, else uses Core, else what is saved', () => {
    const a = { venture_id: 'a', name: 'A' };
    const b = { venture_id: 'b', name: 'B' };
    expect(chooseBusiness(b, [a, b])).toBe(b);
    expect(chooseBusiness(null, [a])).toBe(a);
    expect(chooseBusiness(a, [])).toBe(a);
    expect(chooseBusiness(null, [])).toBeNull();
  });
});
