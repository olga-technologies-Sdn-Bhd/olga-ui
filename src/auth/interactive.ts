import { AppState, Linking, Platform } from 'react-native';
import { coreApi } from '../api/core';
import { ApiError, newIdempotencyKey, withRetries } from '../api/client';
import { APP_ENV, CORE_API_URL } from '../config/env';
import NativeSignIn from '../bluetooth/specs/NativeOlgaSignIn';

export type Method = 'PHONE' | 'EMAIL' | 'GOOGLE' | 'APPLE';
export type Verified = {
  ticket: string;
  provider: Method;
  value?: string;
  name?: string;
  existing: boolean;
  expires: number;
  key: string;
};

export function destination(intent: 'signup' | 'signin', existing: boolean) {
  if (intent === 'signup') return existing ? 'already' : 'name';
  return existing ? 'finish' : 'missing';
}

const cancelled = () => Object.assign(new Error('Cancelled'), { code: 'SIGN_IN_CANCELLED' });
export function wasCancelled(e: unknown) {
  return (e as { code?: string })?.code === 'SIGN_IN_CANCELLED';
}

type Challenge = Awaited<ReturnType<typeof coreApi.challenge>>;

export async function startReviewSignIn(intent: 'signin' | 'signup', email: string) {
  if (Platform.OS !== 'ios' || intent !== 'signin' || email !== 'olga.applereview@gmail.com') return;
  const challenge = await coreApi.challenge({ appReview: true });
  return challenge.app_review_enabled ? challenge : undefined;
}

export async function resolveReviewCode(challenge: Challenge, email: string, code: string) {
  return resolve(challenge, 'APP_REVIEW', email, code);
}

// Core receives Apple's form_post. No credential travels on the return link.
async function androidApple(c: Challenge) {
  const scheme = APP_ENV === 'prod' ? 'olgaapp' : 'olgaapp-dev';
  const params = {
    client_id: APP_ENV === 'prod' ? 'com.olga.connect.auth.prd' : 'com.olga.connect.auth.dev',
    redirect_uri: CORE_API_URL + '/auth/apple/callback', response_type: 'code id_token',
    response_mode: 'form_post', scope: 'name email', nonce: c.nonce, state: c.state,
  };
  const query = Object.entries(params).map(([k,v]) => k + '=' + encodeURIComponent(v)).join('&');
  await new Promise<void>((resolve, reject) => {
    let back: ReturnType<typeof setTimeout> | undefined;
    const timeout = setTimeout(() => finish(cancelled()), 300000);
    const link = Linking.addEventListener('url', ({ url }) => {
      if (url === scheme + '://apple/complete') finish();
      if (url === scheme + '://apple/cancel') finish(cancelled());
      if (url === scheme + '://apple/pending') finish(new ApiError(409, 'MEMBER_DELETION_PENDING', 'Deletion pending'));
      if (url === scheme + '://apple/linked') finish(new ApiError(409, 'MEMBER_IDENTITY_ALREADY_LINKED', 'Already registered'));
      if (url === scheme + '://apple/failed') finish(new ApiError(403, 'PROVIDER_VERIFICATION_FAILED', 'Try again'));
    });
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') back = setTimeout(() => finish(cancelled()), 1200);
    });
    function finish(error?: unknown) {
      clearTimeout(timeout);
      if (back) clearTimeout(back);
      link.remove();
      app.remove();
      if (error) reject(error); else resolve();
    }
    Linking.openURL('https://appleid.apple.com/auth/authorize?' + query).catch(finish);
  });
}

async function resolve(c: Challenge, provider: Method | 'APP_REVIEW', value?: string, token?: string, code?: string, name?: string): Promise<Verified> {
  const key = newIdempotencyKey();
  const submit = (timeoutMs?: number) => coreApi.resolveIdentity({
    ticket: c.ticket, provider: provider === 'APPLE' && Platform.OS === 'android' ? 'APPLE_WEB' : provider,
    value, verification_token: token, authorization_code: code,
  }, { timeoutMs, idempotencyKey: key });
  const result = provider === 'PHONE' ? await submit() : await withRetries(submit);
  return { ticket: c.ticket, provider: provider === 'APP_REVIEW' ? 'EMAIL' : provider, value, name: result.display_name?.trim() || name,
    existing: result.status === 'EXISTING_MEMBER', expires: Date.parse(result.expires_at), key: newIdempotencyKey() };
}

export async function resolveCode(provider: 'EMAIL' | 'PHONE', value: string, token: string) {
  return resolve(await coreApi.challenge(), provider, value, token);
}

export async function socialLogin(provider: 'APPLE' | 'GOOGLE') {
  const c = await coreApi.challenge();
  if ((provider === 'APPLE' && c.apple_enabled === false) || (provider === 'GOOGLE' && !c.google_audience))
    throw new ApiError(503, 'PROVIDER_NOT_CONFIGURED', 'Provider unavailable');
  if (provider === 'APPLE' && Platform.OS === 'android') {
    await androidApple(c);
    return resolve(c, provider);
  }
  if (!NativeSignIn) throw new ApiError(503, 'PROVIDER_NOT_CONFIGURED', 'Provider unavailable');
  const audience = provider === 'GOOGLE' ? c.google_audience ?? '' : '';
  const response: { token: string; code?: string; name?: string } =
    JSON.parse(await NativeSignIn.authenticate(provider, c.nonce, audience));
  if (!response.token) throw new ApiError(403, 'PROVIDER_VERIFICATION_FAILED', 'Verification failed');
  return resolve(c, provider, undefined, response.token, response.code, response.name);
}
export async function socialOwnershipProof(provider: 'APPLE' | 'GOOGLE') {
  const verified = await socialLogin(provider);
  if (!verified.existing) throw new ApiError(403, 'CONTACT_ACCOUNT_MISMATCH', 'Verify your registered account.');
  return { provider, value: provider, verification_token: verified.ticket };
}

export const clearSocial = () => NativeSignIn?.clear().catch(() => undefined);
