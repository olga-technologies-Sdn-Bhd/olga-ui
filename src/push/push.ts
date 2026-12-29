import notifee, { EventType } from '@notifee/react-native';
import { getApps } from '@react-native-firebase/app';
import {
  AuthorizationStatus,
  getAPNSToken,
  getInitialNotification,
  getMessaging,
  getToken,
  hasPermission,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  registerDeviceForRemoteMessages,
  requestPermission,
} from '@react-native-firebase/messaging';
import { PermissionsAndroid, Platform } from 'react-native';

// Push notifications. Core sends them through Azure Notification Hubs: FCM to
// Android, APNs straight to iPhone. The app only has to:
//   1. ask permission and hand Core this phone's token (with /v1/me/devices),
//   2. open the right screen when a notification is tapped.
// While the app is open, chat updates live and Commits show their own banner,
// so a push that arrives then isn't shown again.

export type PushRegistration = { push_provider: 'FCM' | 'APNS'; push_token: string };

// Firebase is only set up when the build has its config file.
function messaging() {
  return getApps().length ? getMessaging() : null;
}

async function androidAllowed(ask: boolean): Promise<boolean> {
  // Android 12 and older show notifications without asking.
  if (Number(Platform.Version) < 33) return true;
  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  if (await PermissionsAndroid.check(permission)) return true;
  if (!ask) return false;
  return (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED;
}

// iOS gives the APNs token a moment after registering.
async function apnsToken(m: NonNullable<ReturnType<typeof messaging>>): Promise<string | null> {
  for (let i = 0; i < 5; i++) {
    const token = await getAPNSToken(m);
    if (token) return token;
    await new Promise<void>((resolve) => setTimeout(() => resolve(), 1000));
  }
  return null;
}

// Whether this phone lets Ol-ga show notifications right now.
export async function pushAllowed(): Promise<boolean> {
  const m = messaging();
  if (!m) return false;
  if (Platform.OS === 'android') return androidAllowed(false);
  const status = await hasPermission(m);
  return status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL;
}

// Whether the phone would still show its own permission prompt (not yet answered).
export async function pushUndecided(): Promise<boolean> {
  const m = messaging();
  if (!m) return false;
  if (Platform.OS === 'android') return Number(Platform.Version) >= 33 && !(await androidAllowed(false));
  return (await hasPermission(m)) === AuthorizationStatus.NOT_DETERMINED;
}

// This phone's push token for Core, or null when push is off or not allowed.
// With ask, the permission prompt is shown if the member hasn't answered yet.
export async function pushRegistration(ask: boolean): Promise<PushRegistration | null> {
  const m = messaging();
  if (!m) return null;
  if (Platform.OS === 'android') {
    if (!(await androidAllowed(ask))) return null;
    const token = await getToken(m);
    return token ? { push_provider: 'FCM', push_token: token } : null;
  }
  const status = ask ? await requestPermission(m) : await hasPermission(m);
  if (status !== AuthorizationStatus.AUTHORIZED && status !== AuthorizationStatus.PROVISIONAL) return null;
  await registerDeviceForRemoteMessages(m);
  const token = await apnsToken(m);
  return token ? { push_provider: 'APNS', push_token: token } : null;
}

// Android can replace its token; Core must get the new one. (APNs tokens are
// re-read at every sign-in.) Returns a function that stops listening.
export function onPushTokenChange(send: (push: PushRegistration) => void): () => void {
  const m = messaging();
  if (!m || Platform.OS !== 'android') return () => {};
  return onTokenRefresh(m, (token) => send({ push_provider: 'FCM', push_token: token }));
}

// What Core puts in a push's data (see Olga.Core ChatPush and ProductNotifications).
export type PushData = {
  type?: string;
  conversation_id?: string;
  message_id?: string;
  resource_type?: string;
  resource_id?: string;
  member_id?: string;
  event_id?: string;
  request_id?: string;
  // Local reminders carry only an account and a key into that account's notes.
  reminder_owner?: string;
  reminder_link?: string;
};

// A tapped notification is held until the signed-in app can open it.
let pending: PushData | null = null;
let opener: ((data: PushData) => boolean) | null = null;

function flush() {
  if (pending && opener && opener(pending)) pending = null;
}

function capture(data: Record<string, unknown> | undefined) {
  if (!data) return;
  pending = data as PushData;
  flush();
}

let started = false;

// Once, at app start: the notification that opened the app, and any tapped later.
export function startPushTaps() {
  if (started) return;
  started = true;
  // Local reminders also work without a Firebase registration.
  notifee
    .getInitialNotification()
    .then((opened) => capture(opened?.notification.data))
    .catch(() => {});
  notifee.onForegroundEvent(({ type, detail }) => {
    if (type === EventType.PRESS) capture(detail.notification?.data);
  });
  const m = messaging();
  if (!m) return;
  getInitialNotification(m)
    .then((message) => capture(message?.data))
    .catch(() => {});
  onNotificationOpenedApp(m, (message) => capture(message.data));
}

// The signed-in app says how to open a tapped notification (null when it goes away).
export function setPushOpener(open: ((data: PushData) => boolean) | null) {
  opener = open;
  flush();
}

// A push that arrives while the app is open (Android and iOS show nothing then).
export type ForegroundPush = { title?: string; body?: string; data: PushData };

export function onForegroundPush(listener: (push: ForegroundPush) => void): () => void {
  const m = messaging();
  if (!m) return () => {};
  return onMessage(m, (message) =>
    listener({ title: message.notification?.title, body: message.notification?.body, data: (message.data ?? {}) as PushData })
  );
}
