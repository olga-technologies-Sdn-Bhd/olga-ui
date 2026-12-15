import { Platform } from 'react-native';
import { authorize } from 'react-native-app-auth';
import { environment } from '../config/environments/selected';
import type { RawContact } from './contacts';

// Reads the member's Google contacts once: sign in on Google's own page, read,
// then hand the access back. The token is held in memory only, goes to nobody
// but Google, and is never logged.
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

export async function readGoogleContacts(): Promise<RawContact[]> {
  if (!config) throw new Error('Google contacts are not set up');
  const ios = Platform.OS === 'ios';
  const clientId = ios ? config.iosClientId : config.androidClientId;
  // Android's scheme is claimed in AndroidManifest.xml; iOS needs no entry.
  const scheme = ios ? clientId.split('.').reverse().join('.') : config.androidPackage;
  const { accessToken } = await authorize({
    clientId,
    redirectUrl: `${scheme}:/google`,
    scopes: ['https://www.googleapis.com/auth/contacts.readonly'],
    serviceConfiguration: {
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
    },
    usePKCE: true,
    additionalParameters: { prompt: 'select_account' },
  });
  try {
    return await readAll(accessToken);
  } finally {
    fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `token=${encodeURIComponent(accessToken)}`,
    }).catch(() => undefined);
  }
}
