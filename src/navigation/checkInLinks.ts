import { AppState, Linking } from 'react-native';
import * as Keychain from 'react-native-keychain';
import { newIdempotencyKey } from '../api/client';
import { keychainService } from '../config/env';
import { CheckInCode, checkInLinkBase, readCheckInCode } from '../events/checkInCode';

type Pending = { code: CheckInCode; expiresAt: number } | { ticket: string; expiresAt: number };

const service = keychainService('olga.pending-check-in');
const lifetime = 24 * 60 * 60 * 1000;
let pending: Pending | null = null;
let revision = 0;
let opener: ((code: CheckInCode) => boolean) | null = null;
let storage = Promise.resolve();
let resolving = false;
let startup: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function save(value: Pending | null) {
  const operation = storage.then(async () => {
    if (value) {
      const stored = await Keychain.setGenericPassword(service, JSON.stringify(value), {
        service, accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      if (!stored) throw new Error('Could not save pending event check-in');
    } else {
      await Keychain.resetGenericPassword({ service });
    }
  });
  storage = operation.catch(() => {});
  return operation;
}

function capture(url: string | null | undefined) {
  const code = readCheckInCode(url);
  if (!code) return;
  revision++;
  pending = { code, expiresAt: Date.now() + lifetime };
  void save(pending).catch(() => {});
  flushCheckInLinks();
}

async function resolveTicket(value: Pending & { ticket: string }) {
  if (resolving || !opener) return;
  resolving = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(checkInLinkBase + '/v1/event-check-in-handoffs/resolve', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify({ ticket: value.ticket }),
    });
    if (pending !== value) return;
    if (response.status === 404) {
      pending = null;
      await save(null);
      return;
    }
    if (!response.ok) return;
    const result = await response.json();
    const code = typeof result.event_id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(result.event_id)
      ? { eventId: result.event_id, token: 'deferred:' + value.ticket }
      : null;
    if (!code || pending !== value) return;
    pending = { code, expiresAt: value.expiresAt };
    await save(pending).catch(() => {});
    flushCheckInLinks();
  } catch {
    // Keep the ticket for a retry.
  } finally {
    clearTimeout(timeout);
    resolving = false;
    if (pending === value && opener !== null && !retryTimer && AppState.currentState === 'active') {
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        flushCheckInLinks();
      }, 15000);
    }
  }
}

export function flushCheckInLinks() {
  const value = pending;
  if (!value) return;
  if (value.expiresAt <= Date.now()) {
    pending = null;
    void save(null).catch(() => {});
    return;
  }
  if ('ticket' in value) {
    void resolveTicket(value);
    return;
  }
  if (opener?.(value.code) && pending === value) {
    pending = null;
    void save(null).catch(() => {});
  }
}

async function restore() {
  const before = revision;
  const url = await Linking.getInitialURL().catch(() => null);
  if (revision !== before) return;
  if (readCheckInCode(url)) {
    capture(url);
    return;
  }
  try {
    const stored = await Keychain.getGenericPassword({ service });
    if (revision !== before) return;
    if (stored) {
      const value = JSON.parse(stored.password) as Pending;
      const valid = value && typeof value.expiresAt === 'number' && value.expiresAt > Date.now()
        && ('ticket' in value
          ? typeof value.ticket === 'string' && /^[A-Za-z0-9_-]{40,256}$/.test(value.ticket)
          : typeof value.code?.eventId === 'string' && typeof value.code?.token === 'string');
      if (valid) {
        pending = value;
        flushCheckInLinks();
        return;
      }
      await save(null);
    }
  } catch {
    // A storage failure must not block normal app startup.
  }
}

export function startCheckInLinks(): Promise<void> {
  if (startup) return startup;
  Linking.addEventListener('url', ({ url }) => capture(url));
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      flushCheckInLinks();
    }
  });
  startup = restore().catch(() => {});
  return startup;
}

// The signed-in app opens the preserved code after authentication/onboarding.
export function setCheckInOpener(open: ((code: CheckInCode) => boolean) | null) {
  opener = open;
  flushCheckInLinks();
}
