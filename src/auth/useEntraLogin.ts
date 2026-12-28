import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';
import { inAppEmailOtp } from './entraConfig';
import {
  isNativeAuthUnavailable,
  isRegistrationRequired,
  isUserNotFound,
  NativeAuthError,
  nativeAuthClient,
  NativeTokenResponse,
} from './nativeAuthClient';

// Clear credentials left behind by older browser-based builds.
export async function clearSession() {
  await Keychain.resetGenericPassword({ service: keychainService('olga.entra.session') });
}

// Google Contacts still uses AppAuth for separate, optional contact consent.
export function isUserCancelledLogin(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  // iOS reports closing the page only as AppAuth's general error -3.
  return message.includes('cancel') || message.includes('dismiss') || message.includes('org.openid.appauth.general error -3.');
}

// Hermes (RN 0.74+) provides atob at runtime; RN's TS lib just doesn't declare it.
declare function atob(data: string): string;

// Core verifies the signed token. This local check catches input mismatches early.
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

// In-app email OTP (Entra native auth). Kept in memory only, never persisted
// or logged: the continuation token is as sensitive as a password reset link.
export type PendingEmail = { flow: 'signin' | 'signup'; email: string; continuationToken: string };

// A verification challenge never changes the active member session.
export async function startEmailProof(
  email: string,
  options: { existingOnly?: boolean } = {},
): Promise<{ mode: 'unavailable' } | { mode: 'otp'; codeLength: number; pending: PendingEmail }> {
  if (!inAppEmailOtp) return { mode: 'unavailable' };
  let flow: PendingEmail['flow'] = 'signin';
  let continuation: string;
  try {
    continuation = (await nativeAuthClient.signInInitiate(email)).continuation_token;
  } catch (error) {
    if (isNativeAuthUnavailable(error) || isRegistrationRequired(error)) return { mode: 'unavailable' };
    if (options.existingOnly || !isUserNotFound(error)) throw error;
    flow = 'signup';
    continuation = (await nativeAuthClient.signUpStart(email)).continuation_token;
  }
  const challenge = flow === 'signin'
    ? await nativeAuthClient.signInChallenge(continuation)
    : await nativeAuthClient.signUpChallenge(continuation);
  if (challenge.challenge_type === 'redirect') return { mode: 'unavailable' };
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
