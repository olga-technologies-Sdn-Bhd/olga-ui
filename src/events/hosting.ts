import { ApiError } from '../api/client';
import type { HostedEvent, HostedEventRequest } from '../api/types';

// Member-hosted events: the form's values and what they mean.

export type HostForm = {
  name: string;
  description: string;
  day: Date | null; // local midnight
  time: number | null; // minutes after midnight
  duration: number; // minutes
  venueId: string | null;
  customVenue: string; // used when there's no venueId
  seats: string; // empty: no limit
};

export const emptyForm = (venueId: string | null = null): HostForm => ({
  name: '', description: '', day: null, time: null, duration: 120, venueId, customVenue: '', seats: '',
});

const DURATIONS = [60, 120, 180, 240, 360];
export const durationOptions = (current: number) => (DURATIONS.includes(current) ? DURATIONS : [...DURATIONS, current].sort((a, b) => a - b));
export function durationLabel(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

export function timeLabel(minutes: number) {
  const h = Math.floor(minutes / 60);
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

// Half hours, plus the event's own time when it isn't on the half hour.
export function timeOptions(current: number | null) {
  const slots = Array.from({ length: 48 }, (_, i) => i * 30);
  return current === null || slots.includes(current) ? slots : [...slots, current].sort((a, b) => a - b);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayLabel = (d: Date) => `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

export function dayOptions(now: Date, current: Date | null, count = 120) {
  const days = Array.from({ length: count }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
  if (current && !days.some((d) => d.getTime() === current.getTime())) days.push(current);
  return days.sort((a, b) => a.getTime() - b.getTime());
}

export function startOf(form: HostForm): Date | null {
  if (!form.day || form.time === null) return null;
  return new Date(form.day.getFullYear(), form.day.getMonth(), form.day.getDate(), Math.floor(form.time / 60), form.time % 60);
}

// What still stops the form from being saved, or null.
export function formProblem(form: HostForm, now = Date.now()): string | null {
  if (!form.name.trim()) return 'Give your event a name.';
  const start = startOf(form);
  if (!start) return 'Choose a date and a start time.';
  if (start.getTime() <= now) return 'Choose a time in the future.';
  const seats = form.seats.trim();
  if (seats && (!/^\d+$/.test(seats) || Number(seats) < 1 || Number(seats) > 32767)) return 'Seats must be a number, or leave it empty.';
  return null;
}

// PUT replaces the event, so fields the form doesn't show are carried over.
export function toRequest(form: HostForm, existing?: HostedEvent): HostedEventRequest {
  const start = startOf(form);
  if (!start) throw new Error('No start time');
  const venueId = form.venueId ?? undefined;
  const seats = form.seats.trim();
  return {
    name: form.name.trim(),
    starts_at: start.toISOString(),
    ends_at: new Date(start.getTime() + form.duration * 60000).toISOString(),
    description: form.description.trim() || undefined,
    venue_id: venueId,
    custom_venue_text: venueId ? undefined : form.customVenue.trim() || undefined,
    capacity: seats ? Number(seats) : undefined,
    min_attendees: seats ? existing?.min_attendees : undefined,
    theme: existing?.theme,
    venue_package_id: venueId && venueId === existing?.venue_id ? existing?.venue_package_id : undefined,
  };
}

export function formFrom(event: HostedEvent): HostForm {
  const start = new Date(event.starts_at);
  return {
    name: event.name,
    description: event.description ?? '',
    day: new Date(start.getFullYear(), start.getMonth(), start.getDate()),
    time: start.getHours() * 60 + start.getMinutes(),
    duration: Math.max(1, Math.round((new Date(event.ends_at).getTime() - start.getTime()) / 60000)),
    venueId: event.venue_id ?? null,
    customVenue: event.custom_venue_text ?? '',
    seats: event.capacity ? String(event.capacity) : '',
  };
}

export function hostedState(event: Pick<HostedEvent, 'status' | 'ends_at'>, now = Date.now()) {
  if (event.status === 'CANCELLED') return 'cancelled' as const;
  if (event.status === 'COMPLETED' || new Date(event.ends_at).getTime() <= now) return 'ended' as const;
  return event.status === 'DRAFT' ? ('draft' as const) : ('published' as const);
}

export const STATE_LABELS = { draft: 'Draft', published: 'Published', ended: 'Ended', cancelled: 'Cancelled' };

export function hostingError(e: unknown): string {
  switch (e instanceof ApiError ? e.code : null) {
    case 'RESOURCE_VERSION_CONFLICT':
      return 'This event was changed somewhere else. Go back, open it again and retry.';
    case 'EVENT_ALREADY_ENDED':
      return 'This event’s time has passed. Choose a new date.';
    case 'EVENT_CAPACITY_BELOW_CONFIRMED':
      return 'More people have already registered than that. Choose more seats.';
    case 'EVENT_GUEST_LIMITS_INVALID':
      return 'Check the number of seats.';
    case 'EVENT_TIME_RANGE_INVALID':
      return 'The event must end after it starts.';
    case 'EVENT_NOT_EDITABLE':
    case 'EVENT_STATE_CONFLICT':
    case 'EVENT_NOT_AVAILABLE':
      return 'This event can’t be changed any more.';
    case 'HOSTED_EVENT_NOT_FOUND':
      return 'This event is no longer available.';
    default:
      return 'That didn’t work. Check your connection and try again.';
  }
}
