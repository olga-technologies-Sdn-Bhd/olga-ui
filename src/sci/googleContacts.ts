import { Platform } from 'react-native';
import { authorize, AuthConfiguration, refresh } from 'react-native-app-auth';
import { environment } from '../config/environments/selected';
import type { RawContact } from './contacts';

// Finds the people in the member's Google account, as Happenstance does: saved
// contacts, "Other contacts", meeting attendees and the people they emailed
// (headers only). Sign in on Google's own page once, then read again silently
// with Google's refresh token until the member disconnects. Tokens and what is
// read go to nobody but Google (and the matching lookup), and are never logged.
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,organizations,addresses';

const config = environment.googleContacts;
export const googleContactsReady = !!(Platform.OS === 'ios' ? config?.iosClientId : config?.androidClientId);

type GooglePerson = {
  resourceName: string;
  names?: { displayName?: string }[];
  emailAddresses?: { value?: string }[];
  phoneNumbers?: { value?: string; canonicalForm?: string }[];
  organizations?: { name?: string; title?: string }[];
  addresses?: { city?: string }[];
};

const toRaw = (p: GooglePerson): RawContact => ({
  recordID: `google:${p.resourceName}`,
  displayName: p.names?.[0]?.displayName,
  emailAddresses: (p.emailAddresses ?? []).flatMap((e) => (e.value ? [{ email: e.value }] : [])),
  phoneNumbers: (p.phoneNumbers ?? []).flatMap((n) => {
    const number = n.canonicalForm ?? n.value;
    return number ? [{ number }] : [];
  }),
  company: p.organizations?.[0]?.name,
  jobTitle: p.organizations?.[0]?.title,
  postalAddresses: (p.addresses ?? []).map((a) => ({ city: a.city })),
});

const get = async <T,>(token: string, url: string): Promise<T> => {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Google answered ${response.status}`);
  return (await response.json()) as T;
};

// Saved contacts, and "Other contacts" (people Gmail saved for the member).
async function readPeople(token: string, other: boolean): Promise<RawContact[]> {
  const people: RawContact[] = [];
  let page = '';
  for (let i = 0; i < MAX_PAGES; i++) {
    const url = other
      ? `https://people.googleapis.com/v1/otherContacts?readMask=names,emailAddresses,phoneNumbers&pageSize=${PAGE_SIZE}`
      : `https://people.googleapis.com/v1/people/me/connections?personFields=${PERSON_FIELDS}&pageSize=${PAGE_SIZE}`;
    const body = await get<{ connections?: GooglePerson[]; otherContacts?: GooglePerson[]; nextPageToken?: string }>(
      token,
      `${url}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`,
    );
    people.push(...(body.connections ?? body.otherContacts ?? []).map(toRaw));
    if (!body.nextPageToken) break;
    page = body.nextPageToken;
  }
  return people;
}

// People found by email address, with the name Google gave them if any.
type Found = Map<string, string>;
const NOT_PEOPLE = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|calendar-notification|support|info|news(letter)?|billing|alerts?)[@+.]/i;
function addPerson(found: Found, email: string | undefined, name: string | undefined, self: string) {
  const address = (email ?? '').trim().toLowerCase();
  if (!address.includes('@') || address === self || NOT_PEOPLE.test(address) || address.endsWith('calendar.google.com')) return;
  if (!found.has(address) || (!found.get(address) && name)) found.set(address, (name ?? '').trim().replace(/^"|"$/g, ''));
}
const asContacts = (found: Found, kind: string): RawContact[] =>
  [...found].map(([email, name]) => ({ recordID: `google:${kind}:${email}`, displayName: name || email, emailAddresses: [{ email }] }));

// Everyone in the member's meetings over the last year (attendees only).
const CALENDAR_PAGES = 4;
async function readCalendar(token: string, self: string): Promise<RawContact[]> {
  const found: Found = new Map();
  const from = new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString();
  let page = '';
  for (let i = 0; i < CALENDAR_PAGES; i++) {
    const body = await get<{ items?: { attendees?: { email?: string; displayName?: string; self?: boolean; resource?: boolean }[] }[]; nextPageToken?: string }>(
      token,
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&maxResults=2500&timeMin=${encodeURIComponent(from)}&fields=items(attendees(email,displayName,self,resource)),nextPageToken${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`,
    );
    for (const event of body.items ?? []) for (const a of event.attendees ?? []) if (!a.self && !a.resource) addPerson(found, a.email, a.displayName, self);
    if (!body.nextPageToken) break;
    page = body.nextPageToken;
  }
  return asContacts(found, 'calendar');
}

// The people the member wrote to: To and Cc of their sent mail, headers only
// (never subjects or bodies), the latest few hundred messages.
const SENT_MAX = 400;
const PARALLEL = 8;
// "Name" <a@b.com>, c@d.com, "Tan, Maya" <m@t.com> -> [name, address] pairs.
export function parseAddresses(header: string): [string, string][] {
  const parts = header.match(/(?:"[^"]*"|[^,])+/g) ?? [];
  return parts.flatMap((part) => {
    const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(part);
    const address = angled?.[1] ?? /[^\s<>"]+@[^\s<>"]+/.exec(part)?.[0];
    if (!address) return [];
    const name = angled ? part.slice(0, angled.index).trim().replace(/^"|"$/g, '') : '';
    return [[name, address] as [string, string]];
  });
}
async function readSentMail(token: string, self: string): Promise<RawContact[]> {
  const ids: string[] = [];
  let page = '';
  while (ids.length < SENT_MAX) {
    const body = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(
      token,
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=SENT&maxResults=500&q=${encodeURIComponent('newer_than:2y')}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`,
    );
    ids.push(...(body.messages ?? []).map((m) => m.id));
    if (!body.nextPageToken) break;
    page = body.nextPageToken;
  }
  const found: Found = new Map();
  const queue = ids.slice(0, SENT_MAX);
  const work = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const message = await get<{ payload?: { headers?: { name: string; value: string }[] } }>(
        token,
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=To&metadataHeaders=Cc&fields=payload/headers`,
      ).catch(() => null);
      for (const h of message?.payload?.headers ?? [])
        for (const [name, address] of parseAddresses(h.value)) addPerson(found, address, name, self);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  return asContacts(found, 'mail');
}

export const SCOPES = {
  contacts: 'https://www.googleapis.com/auth/contacts.readonly',
  other: 'https://www.googleapis.com/auth/contacts.other.readonly',
  calendar: 'https://www.googleapis.com/auth/calendar.readonly',
  mail: 'https://www.googleapis.com/auth/gmail.metadata',
} as const;

// Reads what the member allowed (Google lets them untick any of it). A part
// that fails is left out rather than failing the rest.
async function readAll(token: string, granted: string[], self: string): Promise<RawContact[]> {
  const has = (scope: string) => granted.length === 0 || granted.some((g) => g === scope || g.endsWith(scope.split('/').pop()!));
  const parts = await Promise.allSettled([
    has(SCOPES.contacts) ? readPeople(token, false) : Promise.resolve([]),
    has(SCOPES.other) ? readPeople(token, true) : Promise.resolve([]),
    has(SCOPES.calendar) ? readCalendar(token, self) : Promise.resolve([]),
    has(SCOPES.mail) ? readSentMail(token, self) : Promise.resolve([]),
  ]);
  if (parts.every((p) => p.status === 'rejected')) throw (parts[0] as PromiseRejectedResult).reason;
  return parts.flatMap((p) => (p.status === 'fulfilled' ? p.value : []));
}

const ios = Platform.OS === 'ios';
const auth = (): AuthConfiguration => {
  const clientId = (ios ? config?.iosClientId : config?.androidClientId) ?? '';
  // Android's scheme is claimed in AndroidManifest.xml; iOS needs no entry.
  const scheme = ios ? clientId.split('.').reverse().join('.') : config?.androidPackage;
  return {
    clientId,
    redirectUrl: `${scheme}:/google`,
    scopes: [...Object.values(SCOPES), 'email'],
    serviceConfiguration: {
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
    },
    usePKCE: true,
  };
};

// renewal: Google's refresh token, kept in the Keychain (contactSources.ts) so
// the contacts can be read again without asking; revoked on disconnect.
export type GoogleRead = { contacts: RawContact[]; renewal: string | null };

// Which account was connected, to show it and to tell accounts apart.
async function accountEmail(token: string): Promise<string> {
  const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${token}` } });
  const body = response.ok ? ((await response.json()) as { email?: string }) : {};
  return body.email ?? 'Google account';
}

export async function connectGoogleContacts(): Promise<GoogleRead & { email: string }> {
  if (!config) throw new Error('Google contacts are not set up');
  // consent + offline: Google gives a refresh token only when it asks.
  const result = await authorize({ ...auth(), additionalParameters: { prompt: 'consent', access_type: 'offline' } });
  const email = await accountEmail(result.accessToken);
  const contacts = await readAll(result.accessToken, result.scopes ?? [], email.toLowerCase());
  return { contacts, email, renewal: result.refreshToken || null };
}

// Null when Google no longer accepts the renewal (revoked or expired): connect again.
export async function rereadGoogleContacts(renewal: string, email: string): Promise<GoogleRead | null> {
  if (!config) return null;
  let token;
  try {
    token = await refresh(auth(), { refreshToken: renewal });
  } catch (e) {
    if (/invalid_grant|unauthorized_client|invalid_client/i.test(String((e as Error)?.message ?? e))) return null;
    throw e;
  }
  return { contacts: await readAll(token.accessToken, [], email.toLowerCase()), renewal: token.refreshToken ?? renewal };
}

export async function disconnectGoogle(renewal: string) {
  await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `token=${encodeURIComponent(renewal)}`,
  }).catch(() => undefined);
}
