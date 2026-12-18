// Ol-ga places: venues where members meet. They come from Core
// (GET /v1/venues), with the details admins enter (type, cuisine, area,
// description, address, map position). Until a dev server has that API, the
// app shows sample places instead, marked as a preview.

import { ApiError } from './client';
import { coreApi } from './core';
import type { EventSummary, VenueDetail, VenueSummary } from './types';

export type PlaceCategory = 'HOTEL' | 'RESTAURANT' | 'ROOFTOP' | 'COWORKING' | 'VENUE';

export type Place = {
  place_id: string;
  name: string;
  category: PlaceCategory;
  area: string; // e.g. KLCC
  city: string;
  tagline: string; // e.g. "Lobby lounge and Ol-ga table"
  partner: boolean; // an Ol-ga partner venue
  members_here: number; // members there right now
  offer: string; // short, for the list, e.g. "Ol-ga Set RM 100"
  perks: string[]; // what members get, for the place page
  events_here: { name: string; when: string; event_id?: string }[];
  // Two warm tones for the picture placeholder, for venues without a photo.
  tones: [string, string];
  // From the venue's details, when an admin entered them.
  type?: string; // e.g. "Restaurant", as entered
  cuisines?: string[];
  description?: string;
  address?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
};

// "Restaurant · Italian, Japanese": the venue's own type (or the sample's category) and cuisine.
// The venue page lists every cuisine itself, so it asks without them.
export function placeKind(p: Place, withCuisine = true): string {
  const type = p.type || (p.category === 'VENUE' ? '' : categoryLabel(p.category));
  const cuisine = withCuisine ? (p.cuisines ?? []).slice(0, 2).join(', ') : '';
  return [type, cuisine].filter(Boolean).join(' · ') || categoryLabel(p.category);
}

// "Bukit Damansara, Kuala Lumpur" (the city once when the area is the city).
export function placeWhere(p: Place): string {
  return [p.area, p.city].filter((x, i, all) => !!x && all.findIndex((y) => y?.toLowerCase() === x.toLowerCase()) === i).join(', ');
}

// A map pin needs both coordinates, finite and in range (0 is a real coordinate).
export function placeHasPosition(p: Place): boolean {
  const { latitude: lat, longitude: lng } = p;
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export const PLACE_CATEGORIES: { key: PlaceCategory | 'ALL'; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'HOTEL', label: 'Hotels' },
  { key: 'RESTAURANT', label: 'Restaurants' },
  { key: 'ROOFTOP', label: 'Rooftops' },
  { key: 'COWORKING', label: 'Co-working' },
];

export const categoryLabel = (c: PlaceCategory) =>
  ({ HOTEL: 'Hotel', RESTAURANT: 'Restaurant', ROOFTOP: 'Rooftop bar', COWORKING: 'Co-working', VENUE: 'Venue' })[c];

// Whether the places shown are the sample (the venues API isn't on this server yet).
let sample = true;
export const placesAreSample = () => sample;

const SAMPLE: Place[] = [
  {
    place_id: 'plc_aurelia',
    name: 'Aurelia Hotel',
    category: 'HOTEL',
    area: 'KLCC',
    city: 'Kuala Lumpur',
    tagline: 'Lobby lounge and Ol-ga table',
    partner: true,
    members_here: 14,
    offer: 'Ol-ga Set RM 100',
    perks: ['Ol-ga Set dinner · RM 100 per seat', 'Reserved Ol-ga table, weekdays 6 to 10 pm', 'Welcome drink for verified members'],
    events_here: [{ name: 'AI in higher education breakfast', when: 'Thu' }],
    tones: ['#5A4127', '#1E140C'],
  },
  {
    place_id: 'plc_juniper',
    name: 'Juniper Table',
    category: 'RESTAURANT',
    area: 'Bangsar',
    city: 'Kuala Lumpur',
    tagline: 'Private dining room for Ol-ga dinners',
    partner: true,
    members_here: 6,
    offer: 'Ol-ga Set RM 50',
    perks: ['Ol-ga Set lunch · RM 50 per seat', 'Private room for up to 16 guests', 'Members-only tasting menu on Fridays'],
    events_here: [{ name: 'Ol-ga Dinner #6: Future of work', when: 'Fri' }],
    tones: ['#8A4A1C', '#2A1408'],
  },
  {
    place_id: 'plc_skyline',
    name: 'Skyline 51',
    category: 'ROOFTOP',
    area: 'Bukit Bintang',
    city: 'Kuala Lumpur',
    tagline: 'Rooftop bar with a members’ table',
    partner: true,
    members_here: 9,
    offer: 'Members’ table',
    perks: ['Members’ table, Thursday to Saturday', 'Skyline views over Bukit Bintang', 'Quiet corner for one-to-one meetings'],
    events_here: [{ name: 'Edtech investors brunch', when: 'Sat' }],
    tones: ['#3B2E5A', '#0E0A1C'],
  },
  {
    place_id: 'plc_linden',
    name: 'The Linden Grand',
    category: 'HOTEL',
    area: 'Bukit Bintang',
    city: 'Kuala Lumpur',
    tagline: 'Business lounge and meeting suites',
    partner: true,
    members_here: 11,
    offer: 'Ol-ga Set RM 150',
    perks: ['Ol-ga Set dinner · RM 150 per seat', 'Meeting suites by the hour', 'Late checkout for travelling members'],
    events_here: [{ name: 'HR leaders roundtable', when: 'Tue' }],
    tones: ['#4E3A24', '#17100A'],
  },
  {
    place_id: 'plc_foundry',
    name: 'Foundry Works',
    category: 'COWORKING',
    area: 'Mont Kiara',
    city: 'Kuala Lumpur',
    tagline: 'Co-working floor with Ol-ga hot desks',
    partner: true,
    members_here: 8,
    offer: 'Day pass',
    perks: ['Free day pass for verified members', 'Bookable meeting rooms', 'Founder office hours on Wednesdays'],
    events_here: [],
    tones: ['#6E8A80', '#25322D'],
  },
  {
    place_id: 'plc_casaverde',
    name: 'Casa Verde',
    category: 'RESTAURANT',
    area: 'Mont Kiara',
    city: 'Kuala Lumpur',
    tagline: 'Garden terrace for long lunches',
    partner: true,
    members_here: 5,
    offer: 'Ol-ga Set RM 50',
    perks: ['Ol-ga Set lunch · RM 50 per seat', 'Garden terrace tables', 'Ten percent off for verified members'],
    events_here: [{ name: 'Women in AI leadership', when: 'Mon' }],
    tones: ['#7A5A34', '#2A1D0F'],
  },
];

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(() => resolve(), ms));

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TONES: [string, string][] = [
  ['#5A4127', '#1E140C'],
  ['#8A4A1C', '#2A1408'],
  ['#3A2E52', '#120E1C'],
  ['#4A3A2A', '#17110B'],
  ['#3E5A52', '#111C19'],
];
function tonesFor(id: string): [string, string] {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 1000003;
  return TONES[h % TONES.length];
}

// "Now" while it's on, else the weekday.
function when(e: EventSummary) {
  const start = new Date(e.starts_at);
  return start.getTime() <= Date.now() ? 'Now' : WEEKDAYS[start.getDay()];
}

// "Event on now · 2 events coming up".
function taglineFor(events: EventSummary[]) {
  const now = Date.now();
  const on = events.some((e) => new Date(e.starts_at).getTime() <= now);
  const later = events.filter((e) => new Date(e.starts_at).getTime() > now).length;
  return [on ? 'Event on now' : '', later ? `${later} ${later === 1 ? 'event' : 'events'} coming up` : ''].filter(Boolean).join(' · ') || 'No events coming up';
}

const clean = (s?: string | null) => (s ?? '').trim() || undefined;

function fromVenue(v: VenueSummary | VenueDetail, events: EventSummary[]): Place {
  const d = v.details ?? {};
  const area = clean(d.locality) || v.city || v.region || '';
  return {
    place_id: v.venue_id,
    name: v.name,
    category: 'VENUE',
    area,
    city: v.city || v.region || '',
    tagline: taglineFor(events),
    partner: false,
    members_here: v.members_here_now,
    offer: events[0] ? `Next: ${events[0].name}` : '',
    perks: [],
    events_here: events.map((e) => ({ name: e.name, when: when(e), event_id: e.event_id })),
    tones: tonesFor(v.venue_id),
    type: clean(d.venue_type),
    cuisines: (d.cuisines ?? []).map((c) => c.trim()).filter(Boolean),
    description: clean(d.description),
    address: clean(d.address),
    country: v.country_code,
    latitude: d.latitude ?? undefined,
    longitude: d.longitude ?? undefined,
  };
}

// The venues API isn't on this server yet: fall back to the sample.
const missing = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405);

export const placesApi = {
  listPlaces: async (): Promise<Place[]> => {
    try {
      const venues = await coreApi.getVenues();
      sample = false;
      return venues.map((v) => {
        const p = fromVenue(v, v.next_event ? [v.next_event] : []);
        const coming = v.upcoming_event_count ? `${v.upcoming_event_count} ${v.upcoming_event_count === 1 ? 'event' : 'events'} coming up` : '';
        // Members live there means an event is on now (upcoming counts only later ones).
        const tagline = [v.members_here_now > 0 ? 'Event on now' : '', coming].filter(Boolean).join(' · ') || 'No events coming up';
        return { ...p, tagline };
      });
    } catch (e) {
      if (!missing(e)) throw e;
      sample = true;
      await delay(150);
      return SAMPLE;
    }
  },
  getPlace: async (placeId: string): Promise<Place | null> => {
    if (placeId.startsWith('plc_')) {
      await delay(80);
      return SAMPLE.find((p) => p.place_id === placeId) ?? null;
    }
    try {
      const v = await coreApi.getVenue(placeId);
      return fromVenue(v, v.events);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
};
