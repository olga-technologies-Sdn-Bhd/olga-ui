import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { authorize, refresh, AuthConfiguration, AuthorizeResult, RefreshResult } from 'react-native-app-auth';
import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';
import { entraConfig, entraIssuer, entraScopes, inAppEmailOtp } from './entraConfig';
import {
  isNativeAuthUnavailable,
  isRegistrationRequired,
  isUserNotFound,
  NativeAuthError,
  nativeAuthClient,
  NativeTokenResponse,
} from './nativeAuthClient';

// Bare RN CLI equivalent of the Expo guide's expo-auth-session + expo-secure-store
// pair (see Olga.Infrastructure/docs/MOBILE_ENTRA_EXTERNAL_ID.md): authorize()
// runs the whole PKCE authorization-code flow in one native call instead of the
// manual discovery/useAuthRequest/exchangeCodeAsync steps that guide documents,
// and react-native-keychain replaces expo-secure-store for the token at rest.
const KEYCHAIN_SERVICE = keychainService('olga.entra.session');

const authConfig: AuthConfiguration = {
  issuer: entraIssuer,
  clientId: entraConfig.clientId,
  redirectUrl: entraConfig.redirectUri,
  scopes: entraScopes,
  usePKCE: true,
};

type StoredSession = {
  accessToken: string;
  accessTokenExpirationDate: string;
  refreshToken: string | null;
  idToken: string;
  tokenType: string;
  scopes: string[];
};

let sessionWrite: Promise<unknown> = Promise.resolve();

function writeSession(operation: () => Promise<unknown>) {
  const write = sessionWrite.then(operation);
  sessionWrite = write.catch(() => undefined);
  return write;
}

async function saveSession(session: StoredSession) {
  await writeSession(() => Keychain.setGenericPassword(KEYCHAIN_SERVICE, JSON.stringify(session), {
    service: KEYCHAIN_SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }));
}

async function loadSession(): Promise<StoredSession | null> {
  const result = await Keychain.getGenericPassword({ service: KEYCHAIN_SERVICE });
  if (!result) return null;
  try {
    return JSON.parse(result.password) as StoredSession;
  } catch {
    return null;
  }
}

async function clearSession() {
  await writeSession(() => Keychain.resetGenericPassword({ service: KEYCHAIN_SERVICE }));
}

// Heuristic only — AppAuth doesn't give a dedicated "user cancelled" error code
// across iOS/Android, so a cancel/dismiss surfaces as a generic AppAuthError.
// Used to skip the "Sign-in failed" alert when the user just backed out.
export function isUserCancelledLogin(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  // iOS reports closing the page only as AppAuth's general error -3.
  return message.includes('cancel') || message.includes('dismiss') || message.includes('org.openid.appauth.general error -3.');
}

// Hermes (RN 0.74+) provides atob at runtime; RN's TS lib just doesn't declare it.
declare function atob(data: string): string;

// Reads the email claim from the ID token payload. No signature check: the
// token came straight from Microsoft over the PKCE flow and is only used to
// label the local session. Core separately validates the signed ID token when linking identities.
// §10 check: the access token must come from this environment's External ID tenant and
// target the OLGA API. Logs only issuer host and audience, never the token.
function logTokenTarget(accessToken: string) {
  try {
    const payload = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    const issuerHost = typeof claims.iss === 'string' ? claims.iss.split('/')[2] : 'none';
    console.info(`[auth] access token issuer=${issuerHost} audience=${claims.aud} expected_api=${entraConfig.apiScope.split('/')[2]}`);
  } catch {
    console.info('[auth] access token is not a readable JWT');
  }
}

function emailFromIdToken(idToken: string): string | null {
  try {
    const payload = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    if (claims.email_verified === false || claims.email_verified === 'false') return null;
    const email = claims.email ?? claims.emails?.[0];
    return typeof email === 'string' && email.includes('@') ? email : null;
  } catch {
    return null;
  }
}

export type EntraProvider = 'google' | 'apple';

// In-app email OTP (Entra native auth). Kept in memory only, never persisted
// or logged: the continuation token is as sensitive as a password reset link.
export type PendingEmail = { flow: 'signin' | 'signup'; email: string; continuationToken: string };

// Contact verification is separate from the signed-in Entra session. It never
// changes the current user's tokens or member mapping before Core accepts the update.
export async function startEmailProof(email: string): Promise<{ mode: 'browser' } | { mode: 'otp'; codeLength: number; pending: PendingEmail }> {
  if (!inAppEmailOtp) return { mode: 'browser' };
  let flow: PendingEmail['flow'] = 'signin';
  let continuation: string;
  try {
    continuation = (await nativeAuthClient.signInInitiate(email)).continuation_token;
  } catch (error) {
    if (isNativeAuthUnavailable(error) || isRegistrationRequired(error)) return { mode: 'browser' };
    if (!isUserNotFound(error)) throw error;
    flow = 'signup';
    continuation = (await nativeAuthClient.signUpStart(email)).continuation_token;
  }
  const challenge = flow === 'signin'
    ? await nativeAuthClient.signInChallenge(continuation)
    : await nativeAuthClient.signUpChallenge(continuation);
  return { mode: 'otp', codeLength: challenge.code_length ?? 8, pending: { flow, email, continuationToken: challenge.continuation_token } };
}

export function completeEmailProof(pending: PendingEmail, code: string): Promise<NativeTokenResponse> {
  if (pending.flow === 'signin') return nativeAuthClient.signInToken(pending.continuationToken, code);
  return nativeAuthClient.signUpContinue(pending.continuationToken, code)
    .then(result => nativeAuthClient.signInAfterSignUp(result.continuation_token, pending.email));
}

function proofEmail(idToken: string): string {
  if (!idToken) throw new NativeAuthError('missing_id_token', 'Sign-in returned no identity token.');
  const email = emailFromIdToken(idToken)?.trim().toLowerCase();
  if (!email) throw new NativeAuthError('missing_verified_email', 'Sign-in returned no verified email.');
  return email;
}

export function checkedContactEmailToken(email: string, idToken: string): string {
  if (proofEmail(idToken) !== email.trim().toLowerCase())
    throw new NativeAuthError('contact_email_mismatch', 'The verified email does not match the email entered.');
  return idToken;
}

export async function verifyContactEmailInBrowser(email: string): Promise<string> {
  const result = await authorize({ ...authConfig, additionalParameters: { login_hint: email, prompt: 'login', max_age: '0' } });
  return checkedContactEmailToken(email, result.idToken);
}

export type EmailStartResult =
  | { mode: 'otp'; codeLength: number } // code sent; show the in-app OTP screen
  | { mode: 'browser' }; // native auth not available on this tenant: use the hosted page

function sessionFromNative(tokens: NativeTokenResponse): StoredSession {
  return {
    accessToken: tokens.access_token,
    accessTokenExpirationDate: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    refreshToken: tokens.refresh_token ?? null,
    idToken: tokens.id_token,
    tokenType: tokens.token_type,
    scopes: (tokens.scope ?? entraScopes.join(' ')).split(' '),
  };
}
export type EntraLoginOptions = { loginHint?: string; provider?: EntraProvider };

// Values that route Entra straight to the provider (no Microsoft chooser).
// Verified against the dev tenant on 2026-10-02 and the production tenant on
// 2026-10-11 by following the authorize redirect: "Google" ->
// accounts.google.com, "apple" -> appleid.apple.com.
// Case matters for Google: "google" fails with AADSTS90023, and "google.com"
// / "apple.com" fall back to Entra's own sign-in page.
const PROVIDER_DOMAIN_HINT: Record<EntraProvider, string> = {
  google: 'Google',
  apple: 'apple',
};

// Reauthenticate through the same Apple route as sign-in. The address can be
// an Apple relay alias. Never replace the session or reuse its stored ID token.
export async function verifyAppleForDeletion(expectedEmail?: string | null) {
  const { idToken } = await authorize({
    ...authConfig,
    additionalParameters: { domain_hint: PROVIDER_DOMAIN_HINT.apple, prompt: 'login', max_age: '0' },
  });
  const value = proofEmail(idToken);
  if (expectedEmail && value !== expectedEmail.trim().toLowerCase())
    throw new NativeAuthError('contact_email_mismatch', 'Use the Apple account registered with Ol-ga.');
  // A phone session has no Entra email. Core always checks the signed proof
  // against the active identity of the authenticated member.
  return { provider: 'EMAIL' as const, value, verification_token: idToken };
}

// A refresh Microsoft refused (revoked or expired grant, consent or sign-in
// needed) ends the session. One that couldn't reach Microsoft (no internet)
// doesn't: the member stays signed in offline and the refresh is retried.
function refusedByMicrosoft(error: unknown) {
  const e = error as { code?: unknown; message?: unknown } | null;
  const text = `${String(e?.code ?? '')} ${String(e?.message ?? '')}`.toLowerCase();
  return /invalid_grant|invalid_client|unauthorized_client|interaction_required|consent_required|login_required|aadsts/.test(text);
}

// How often to retry an expired session's refresh while offline.
const REFRESH_RETRY_MS = 60000;

async function refreshStored(stored: StoredSession): Promise<StoredSession> {
  const refreshed: RefreshResult = await refresh(authConfig, { refreshToken: stored.refreshToken! });
  // Microsoft can rotate the refresh token; always replace the stored value.
  const next: StoredSession = {
    accessToken: refreshed.accessToken,
    accessTokenExpirationDate: refreshed.accessTokenExpirationDate,
    refreshToken: refreshed.refreshToken ?? stored.refreshToken,
    idToken: refreshed.idToken,
    tokenType: refreshed.tokenType,
    scopes: stored.scopes,
  };
  // §10: confirm a rotated refresh token replaces the stored one.
  console.info(`[auth] session refreshed, refresh token rotated=${Boolean(refreshed.refreshToken) && refreshed.refreshToken !== stored.refreshToken}`);
  logTokenTarget(next.accessToken);
  return next;
}

export function useEntraLogin() {
  // undefined = still restoring from Keychain on app start.
  const [session, setSession] = useState<StoredSession | null | undefined>(undefined);
  const restoreStarted = useRef(false);

  useEffect(() => {
    if (restoreStarted.current) return;
    restoreStarted.current = true;

    (async () => {
      const stored = await loadSession();
      if (!stored) {
        setSession(null);
        return;
      }
      if (new Date(stored.accessTokenExpirationDate).getTime() > Date.now()) {
        setSession(stored);
        return;
      }
      if (!stored.refreshToken) {
        await clearSession();
        setSession(null);
        return;
      }
      try {
        const next = await refreshStored(stored);
        await saveSession(next);
        setSession(next);
      } catch (error) {
        if (refusedByMicrosoft(error)) {
          // Revoked or expired: require an interactive login again.
          await clearSession();
          setSession(null);
        } else {
          // Offline: stay signed in with what the phone has (offline first);
          // the effect below refreshes once Microsoft can be reached.
          setSession(stored);
        }
      }
    })();
  }, []);

  // An expired session kept while offline: refresh it when the app comes back
  // to the foreground, and every minute, until Microsoft answers.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const expired = Boolean(session && new Date(session.accessTokenExpirationDate).getTime() <= Date.now() && session.refreshToken);
  useEffect(() => {
    if (!expired) return;
    let busy = false;
    const retry = async () => {
      const current = sessionRef.current;
      if (busy || !current?.refreshToken || new Date(current.accessTokenExpirationDate).getTime() > Date.now()) return;
      busy = true;
      try {
        const next = await refreshStored(current);
        if (sessionRef.current !== current) return;
        sessionRef.current = next;
        setSession(next);
        await saveSession(next);
      } catch (error) {
        if (sessionRef.current === current && refusedByMicrosoft(error)) {
          sessionRef.current = null;
          setSession(null);
          await clearSession();
        }
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(retry, REFRESH_RETRY_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') retry();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [expired]);

  // Resolves with the email Microsoft verified in the ID token.
  //
  // Every sign-in goes through the same Microsoft-hosted user flow
  // (Docs/MOBILE_ENTRA_EXTERNAL_ID: "Mobile UI provider contract"):
  //   - email: login_hint pre-fills Email OTP;
  //   - provider: domain_hint=google|apple routes straight to that provider.
  // No Google/Apple SDK, client ID or key ever lives in the app.
  const login = useCallback(async ({ loginHint, provider }: EntraLoginOptions = {}): Promise<string | null> => {
    const result: AuthorizeResult = await authorize({
      ...authConfig,
      additionalParameters: provider
        ? { domain_hint: PROVIDER_DOMAIN_HINT[provider] }
        : loginHint
          ? { login_hint: loginHint }
          : undefined,
    });
    const next: StoredSession = {
      accessToken: result.accessToken,
      accessTokenExpirationDate: result.accessTokenExpirationDate,
      refreshToken: result.refreshToken || null,
      idToken: result.idToken,
      tokenType: result.tokenType,
      scopes: result.scopes,
    };
    logTokenTarget(next.accessToken);
    sessionRef.current = next;
    setSession(next);
    await saveSession(next);
    return emailFromIdToken(result.idToken);
  }, []);

  const pendingEmail = useRef<PendingEmail | null>(null);

  // Continue with Email: one action for new and existing customers. Tries
  // native sign-in; an unknown email goes straight into native sign-up — the
  // user is never asked whether they have an account, and both paths show
  // the same "enter the code sent to your email" screen.
  const startEmail = useCallback(async (email: string): Promise<EmailStartResult> => {
    const started = Date.now();
    const challenge = await startEmailProof(email);
    if (challenge.mode === 'browser') return challenge;
    pendingEmail.current = challenge.pending;
    console.info(`[auth] email code requested in ${Date.now() - started} ms`);
    return { mode: 'otp', codeLength: challenge.codeLength };
  }, []);

  // Verifies the code. New customers are signed in with the sign-up
  // continuation token, so there is no second OTP. Resolves with the email.
  const submitEmailCode = useCallback(async (code: string): Promise<string | null> => {
    const pending = pendingEmail.current;
    if (!pending) throw new NativeAuthError('no_pending_challenge', 'Start again');
    const started = Date.now();
    const tokens = await completeEmailProof(pending, code);
    console.info(`[auth] code verified and tokens issued in ${Date.now() - started} ms`);
    const next = sessionFromNative(tokens);
    logTokenTarget(next.accessToken);
    const stored = Date.now();
    pendingEmail.current = null;
    sessionRef.current = next;
    setSession(next);
    await saveSession(next);
    console.info(`[auth] session saved in ${Date.now() - stored} ms`);
    return emailFromIdToken(tokens.id_token);
  }, []);

  // A new challenge sends a fresh code; Entra invalidates the previous one.
  const resendEmailCode = useCallback(async (): Promise<number> => {
    const pending = pendingEmail.current;
    if (!pending) throw new NativeAuthError('no_pending_challenge', 'Start again');
    const challenge =
      pending.flow === 'signin'
        ? await nativeAuthClient.signInChallenge(pending.continuationToken)
        : await nativeAuthClient.signUpChallenge(pending.continuationToken);
    pendingEmail.current = { ...pending, continuationToken: challenge.continuation_token };
    return challenge.code_length ?? 8;
  }, []);

  const cancelEmail = useCallback(() => {
    pendingEmail.current = null;
  }, []);

  // Sign-out is local only: clear every stored token without opening the
  // Entra logout page, so the user never leaves the app.
  const logOut = useCallback(async () => {
    pendingEmail.current = null;
    sessionRef.current = null;
    setSession(null);
    await clearSession();
  }, []);

  const getEmailProof = useCallback(() => sessionRef.current?.idToken ?? null, []);
  return {
    accessToken: session?.accessToken ?? null,
    getEmailProof,
    // Verified email of the current (possibly restored) session.
    email: session ? emailFromIdToken(session.idToken) : null,
    isRestoring: session === undefined,
    login,
    startEmail,
    submitEmailCode,
    resendEmailCode,
    cancelEmail,
    logOut,
  };
}
