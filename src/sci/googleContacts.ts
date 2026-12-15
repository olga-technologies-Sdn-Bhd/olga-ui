import { Platform } from 'react-native';
import { authorize, AuthConfiguration, refresh } from 'react-native-app-auth';
import { environment } from '../config/environments/selected';
import type { RawContact } from './contacts';

// Reads the member's Google contacts: sign in on Google's own page once, then
// read again silently with Google's refresh token until the member
// disconnects. Tokens go to nobody but Google and are never logged.
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,organizations,addresses';

const config = environment.googleContacts;
export const googleContactsReady = !!config;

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

async function readAll(token: string): Promise<RawContact[]> {
  const people: RawContact[] = [];
  let page = '';
  for (let i = 0; i < MAX_PAGES; i++) {
    const response = await fetch(
      `https://people.googleapis.com/v1/people/me/connections?personFields=${PERSON_FIELDS}&pageSize=${PAGE_SIZE}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) throw new Error(`Google contacts answered ${response.status}`);
    const body = (await response.json()) as { connections?: GooglePerson[]; nextPageToken?: string };
    people.push(...(body.connections ?? []).map(toRaw));
    if (!body.nextPageToken) break;
    page = body.nextPageToken;
  }
  return people;
}

const ios = Platform.OS === 'ios';
const auth = (): AuthConfiguration => {
  const clientId = (ios ? config?.iosClientId : config?.androidClientId) ?? '';
  // Android's scheme is claimed in AndroidManifest.xml; iOS needs no entry.
  const scheme = ios ? clientId.split('.').reverse().join('.') : config?.androidPackage;
  return {
    clientId,
    redirectUrl: `${scheme}:/google`,
    scopes: ['https://www.googleapis.com/auth/contacts.readonly', 'email'],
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
  const [contacts, email] = await Promise.all([readAll(result.accessToken), accountEmail(result.accessToken)]);
  return { contacts, email, renewal: result.refreshToken || null };
}

// Null when Google no longer accepts the renewal (revoked or expired): connect again.
export async function rereadGoogleContacts(renewal: string): Promise<GoogleRead | null> {
  if (!config) return null;
  let token;
  try {
    token = await refresh(auth(), { refreshToken: renewal });
  } catch (e) {
    if (/invalid_grant|unauthorized_client|invalid_client/i.test(String((e as Error)?.message ?? e))) return null;
    throw e;
  }
  return { contacts: await readAll(token.accessToken), renewal: token.refreshToken ?? renewal };
}

export async function disconnectGoogle(renewal: string) {
  await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `token=${encodeURIComponent(renewal)}`,
  }).catch(() => undefined);
}
