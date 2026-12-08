import { Linking } from 'react-native';
import { inviteTokenFromLink } from '../sci/inviteLink';

// Invitation links: the app can be opened by one before anyone is signed in.
// The token is held in memory only (never in navigation state, storage or
// logs) until the signed-in app registers an opener; the Accept screen then
// reads it. It is cleared once accepted or found to be no good.

let pending: string | null = null;
let linkRevision = 0;
let openedRevision = 0;
let opener: ((revision: number) => boolean) | null = null;

export function flushInviteLinks() {
  if (!pending || !opener || openedRevision === linkRevision) return;
  const revision = linkRevision;
  if (opener(revision)) openedRevision = revision;
}

function capture(url: string | null | undefined) {
  const token = inviteTokenFromLink(url);
  if (!token || token === pending) return;
  pending = token;
  linkRevision++;
  flushInviteLinks();
}

let started = false;

// Once, at app start: the link that launched the app, and any opened later.
export function startInviteLinks() {
  if (started) return;
  started = true;
  const initialRevision = linkRevision;
  Linking.getInitialURL()
    .then((url) => { if (linkRevision === initialRevision) capture(url); })
    .catch(() => {});
  Linking.addEventListener('url', ({ url }) => capture(url));
}

export function heldInviteToken(revision: number): string | null {
  return revision === linkRevision ? pending : null;
}

export function clearInviteToken(token: string | null) {
  if (pending === token) pending = null;
}

// The signed-in app says how to show the Accept screen (null when it goes away).
export function setInviteOpener(open: ((revision: number) => boolean) | null) {
  opener = open;
  if (!open) openedRevision = 0;
  flushInviteLinks();
}
