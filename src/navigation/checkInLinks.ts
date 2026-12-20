import { Linking } from 'react-native';
import { CheckInCode, readCheckInCode } from '../events/checkInCode';

// Venue check-in codes opened from outside the app: the phone's camera on the
// https QR, or the "Open Ol-ga" button on Core's check-in page. They can arrive
// before sign-in (the link opened the app, or the member had to sign up first);
// the newest one is held in memory until the signed-in app registers an
// opener, then opened once.

let pending: CheckInCode | null = null;
let revision = 0;
let opener: ((code: CheckInCode) => boolean) | null = null;

export function flushCheckInLinks() {
  if (pending && opener) {
    const code = pending;
    if (opener(code) && pending === code) pending = null;
  }
}

function capture(url: string | null | undefined) {
  const code = readCheckInCode(url);
  if (!code) return;
  pending = code;
  revision++;
  flushCheckInLinks();
}

let started = false;

// Once, at app start: the link that launched the app, and any opened later.
export function startCheckInLinks() {
  if (started) return;
  started = true;
  const initialRevision = revision;
  Linking.getInitialURL()
    .then((url) => { if (revision === initialRevision) capture(url); })
    .catch(() => {});
  Linking.addEventListener('url', ({ url }) => capture(url));
}

// The signed-in app says how to open a check-in (null when it goes away).
export function setCheckInOpener(open: ((code: CheckInCode) => boolean) | null) {
  opener = open;
  flushCheckInLinks();
}
