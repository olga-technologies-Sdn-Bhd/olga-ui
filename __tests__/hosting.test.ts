import { ApiError } from '../src/api/client';
import type { HostedEvent } from '../src/api/types';
import { emptyForm, formFrom, formProblem, hostedState, hostingError, toRequest } from '../src/events/hosting';

const now = new Date(2026, 11, 16, 10, 0).getTime();
const filled = { ...emptyForm(), name: 'Founders coffee', day: new Date(2026, 11, 20), time: 9 * 60 + 30 };

describe('host an event form', () => {
  test('needs a name, a date and a future time', () => {
    expect(formProblem(emptyForm(), now)).toBe('Give your event a name.');
    expect(formProblem({ ...filled, time: null }, now)).toBe('Choose a date and a start time.');
    expect(formProblem({ ...filled, day: new Date(2026, 11, 16), time: 9 * 60 }, now)).toBe('Choose a time in the future.');
    expect(formProblem(filled, now)).toBeNull();
  });

  test('seats are optional but must be a positive number', () => {
    expect(formProblem({ ...filled, seats: '0' }, now)).not.toBeNull();
    expect(formProblem({ ...filled, seats: 'ten' }, now)).not.toBeNull();
    expect(formProblem({ ...filled, seats: '20' }, now)).toBeNull();
  });

  test('works out the end from the duration', () => {
    const request = toRequest({ ...filled, duration: 120 });
    expect(Date.parse(request.ends_at) - Date.parse(request.starts_at)).toBe(2 * 3600 * 1000);
  });

  test('a listed venue wins over typed text', () => {
    expect(toRequest({ ...filled, venueId: 'ven_1', customVenue: 'My office' })).toMatchObject({ venue_id: 'ven_1', custom_venue_text: undefined });
    expect(toRequest({ ...filled, customVenue: ' My office ' })).toMatchObject({ venue_id: undefined, custom_venue_text: 'My office' });
  });
});

describe('editing a hosted event', () => {
  const event: HostedEvent = {
    event_id: 'evt_1', name: 'Founders coffee', status: 'DRAFT', e_tag: '"2"',
    starts_at: new Date(2026, 11, 20, 9, 45).toISOString(), ends_at: new Date(2026, 11, 20, 11, 15).toISOString(),
    venue_id: 'ven_1', venue_package_id: 'pkg_1', capacity: 20, min_attendees: 5, theme: 'Coffee',
  };

  test('saving without changes keeps everything', () => {
    expect(toRequest(formFrom(event), event)).toMatchObject({
      starts_at: event.starts_at, ends_at: event.ends_at, venue_id: 'ven_1', venue_package_id: 'pkg_1', capacity: 20, min_attendees: 5, theme: 'Coffee',
    });
  });

  test('another venue drops the old venue’s package', () => {
    expect(toRequest({ ...formFrom(event), venueId: 'ven_2' }, event).venue_package_id).toBeUndefined();
  });
});

describe('hosted event state', () => {
  const later = new Date(now + 3600000).toISOString();
  test.each([
    ['DRAFT', later, 'draft'],
    ['PUBLISHED', later, 'published'],
    ['ACTIVE', later, 'published'],
    ['PUBLISHED', new Date(now - 1000).toISOString(), 'ended'],
    ['COMPLETED', later, 'ended'],
    ['CANCELLED', later, 'cancelled'],
  ])('%s', (status, ends, expected) => {
    expect(hostedState({ status, ends_at: ends }, now)).toBe(expected);
  });

  test('a stale event gets a clear message', () => {
    expect(hostingError(new ApiError(412, 'RESOURCE_VERSION_CONFLICT', ''))).toContain('changed somewhere else');
  });
});
