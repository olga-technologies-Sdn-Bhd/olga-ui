import type { ProfileBody, RelationshipInteraction, SciContact, SciSummary } from '../src/api/types';
import { confirmedMeetingText, personDetails, sciExplanation, sciProgress, venueMapUrl } from '../src/sci/personInfo';

describe('SCI profile information', () => {
  it('shows zero, omits missing goals and waits for the first published count', () => {
    const summary = { projection_status: 'READY', sci_count: 0, goal: { goal_value: 150 } } as SciSummary;
    expect(sciProgress(summary)).toBe('Your SCI™ · 0 of 150');
    expect(sciProgress({ ...summary, goal: null })).toBe('Your SCI™ · 0');
    expect(sciProgress({ ...summary, projection_status: 'RECALCULATING' })).toBeNull();
    expect(sciProgress(null)).toBeNull();
  });

  it('uses the membership flag even at the threshold and excludes frozen contacts', () => {
    const contact = { lifecycle_state: 'CONNECTED', projection_state: 'ACTIVE', score: 30, counts_in_sci: false } as SciContact;
    expect(sciExplanation(contact, false)).toContain('not currently counted');
    expect(sciExplanation({ ...contact, score: 29 }, false)).toContain('below 30%');
    expect(sciExplanation({ ...contact, counts_in_sci: true }, false)).toContain('30% or more');
    expect(sciExplanation({ ...contact, frozen_at: '2026-01-01' }, false)).toContain('Past connections');
    expect(sciExplanation({ ...contact, projection_state: 'UNAVAILABLE' }, false)).toBeNull();
  });

  it('omits private and empty fields and lists the primary industry first', () => {
    const profile = {
      member_id: 'peer',
      professional_details: { city: '  ' },
      industries: [{ name: 'Retail', code: 'R', is_primary: false }, { name: 'Tech', code: 'T', is_primary: true }],
      intent: { text: ' Find partners ', updated_at: '2026-03-01' },
    } as ProfileBody;
    expect(personDetails(profile, false, 'Find a mentor')).toEqual([{ label: 'Your intent', value: 'Find a mentor' }]);
    expect(personDetails(profile, true, '')).toEqual([
      { label: 'Industry', value: 'Tech, Retail' }, { label: 'Their intent', value: 'Find partners' },
    ]);
    expect(personDetails(null, true, '')).toEqual([]);
  });

  it('only builds map searches for physical venue text', () => {
    expect(venueMapUrl('Hall A & B', 'Pune')).toBe('https://www.google.com/maps/search/?api=1&query=Hall%20A%20%26%20B%2C%20Pune');
    expect(venueMapUrl(null, 'Pune')).toBeNull();
    expect(venueMapUrl('Online')).toBeNull();
    expect(venueMapUrl('Join https://example.com/room')).toBeNull();
  });

  it('only labels verified meetings and attributes the result to the viewer', () => {
    const meeting = { outcome_type: 'MEETING', status: 'VERIFIED', occurred_at: '2026-04-21T12:00:00', meeting_result_code: 'FOLLOW_UP' } as RelationshipInteraction;
    expect(confirmedMeetingText(meeting)).toBe('Last confirmed meeting · 21 Apr 2026 · You chose “Follow up”');
    expect(confirmedMeetingText({ ...meeting, status: 'PENDING' })).toBeNull();
    expect(confirmedMeetingText({ ...meeting, status: 'EXPIRED' })).toBeNull();
    expect(confirmedMeetingText({ ...meeting, outcome_type: 'RESULT' })).toBeNull();
  });
});
