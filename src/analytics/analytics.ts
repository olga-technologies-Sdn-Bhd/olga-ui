import { getApps } from '@react-native-firebase/app';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';

// Google Analytics (Firebase): screens, taps, key actions and API problems.
//
// Only fixed names written in this code are sent. Never a member's name, email,
// phone, what they typed, or an ID: labels on screen can contain those, so a tap
// is recorded by its `track` name and not by its label.

type Params = Record<string, string | number>;

// False for an app that isn't registered in Firebase, and in development.
const analyticsOn = () => !__DEV__ && getApps().length > 0;

export function trackEvent(name: string, params: Params = {}) {
  if (!analyticsOn()) return;
  // Analytics must never break the action it records.
  try {
    Promise.resolve(logEvent(getAnalytics(), name as string, params)).catch(() => {});
  } catch {
    // Not recorded.
  }
}

let screen = 'Start';

export function trackScreen(name: string | undefined) {
  if (!name || name === screen) return;
  screen = name;
  trackEvent('screen_view', { screen_name: name, screen_class: name });
}

export const trackTap = (item: string) => trackEvent('tap', { item, screen });

// --- API calls: only those that failed or were slow. The app checks the server
// in the background all the time, so recording every call would bury the rest.

const SLOW_MS = 3000;
const REPEAT_MS = 60000; // the same problem with the same endpoint, e.g. offline
const lastSent = new Map<string, number>();

// The words our API paths are made of. Anything else in a path is an ID, or an
// invitation's secret token, and becomes ":id". A new endpoint's words go here.
const PATH_WORDS = new Set(
  ('v1 v1.0 v2.0 members lookup ventures contacts imports invite-batches invitations accept resend revoke open me sci summary history ' +
    'relationship-outcomes notification-preferences discovery-preference profile profile-picture events attendees consent-policies ' +
    'hosted-events hosting-venue-options event-invitations publish cancel dashboard decline consents register check-in live-mode extend presence connection-requests commits quota meeting-spots incoming outgoing report ' +
    'block blocks connections conversations sync changes messages read receipt mute typing realtime chat negotiate devices ' +
    'privacy-requests auth phone verifications verification-checks attachments intents primary-intents preview venture-intent-sets match-requests ' +
    'matches score-pair live-match-count reach-out decisions notifications oauth2 signup initiate challenge token start continue').split(' ')
);

export function endpointName(method: string, path: string) {
  const parts = path.split(/[?#]/)[0].split('/').filter(Boolean);
  return `${method} /${parts.map((p) => (PATH_WORDS.has(p) ? p : ':id')).join('/')}`;
}

// The member did something, and the server accepted it.
const ACTIONS: Record<string, string> = {
  'POST /v1/members': 'sign_up',
  'POST /v1/events/:id/register': 'event_register',
  'POST /v1/events/:id/check-in': 'event_check_in',
  'POST /v1/events/:id/live-mode': 'go_live',
  'POST /v1/events/:id/live-mode/extend': 'go_live_extend',
  'DELETE /v1/events/:id/live-mode': 'go_live_end',
  'POST /v1/connection-requests': 'commit_send',
  'POST /v1/invite-batches': 'invite_create',
  'POST /v1/invitations/:id/accept': 'invite_accept',
  'POST /v1/me/invitations/:id/accept': 'invite_accept',
  'POST /v1/conversations/:id/messages': 'message_send',
  'POST /v1/ventures': 'business_create',
  'PATCH /v1/me/profile': 'profile_update',
  'POST /v1/members/block': 'member_block',
  'POST /v1/members/:id/report': 'member_report',
  'POST /v1/me/privacy-requests': 'account_delete_request',
};

export function trackApi(method: string, path: string, startedAt: number, result: { status: number; code?: string }, body?: unknown) {
  const endpoint = endpointName(method, path);
  const ms = Date.now() - startedAt;
  if (!result.code) {
    // One endpoint answers a Commit either way.
    const decision = endpoint === 'PATCH /v1/connection-requests/:id' ? (body as { decision?: string } | undefined)?.decision : undefined;
    const action = decision ? (decision === 'ACCEPT' ? 'commit_accept' : 'commit_decline') : ACTIONS[endpoint];
    if (action) trackEvent(action);
    if (ms < SLOW_MS) return;
  }
  const key = `${endpoint} ${result.code ?? 'slow'}`;
  if (Date.now() - (lastSent.get(key) ?? -REPEAT_MS) < REPEAT_MS) return;
  lastSent.set(key, Date.now());
  trackEvent(result.code ? 'api_error' : 'api_slow', { endpoint, status: result.status, ms, ...(result.code ? { code: result.code } : {}) });
}
