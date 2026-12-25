import { Platform } from 'react-native';
import { trackEvent } from '../analytics/analytics';
import { ApiError } from '../api/client';
import { reportError } from './crashReports';

export type DeletionMethod = 'google' | 'apple' | 'email' | 'phone';
type Stage = 'profile' | 'verification' | 'submit' | 'cleanup';

// Native error messages can include the callback URL. Only emit known
// categories, never raw messages, stack frames, claims or proof values.
const knownCodes = new Set([
  'missing_id_token', 'missing_verified_email', 'contact_email_mismatch',
  'authorization_failed', 'authentication_failed', 'token_exchange_failed', 'authorize_failed',
  'configuration_error', 'token_refresh_failed', 'authorization_error', 'browser_error',
  'service_configuration_fetch_error', 'browser_not_found', 'network_error',
  'invalid_grant', 'invalid_request', 'access_denied', 'SESSION_CHANGED',
  'CONTACT_VERIFICATION_REQUIRED', 'CONTACT_ACCOUNT_MISMATCH', 'EMAIL_VERIFICATION_REQUIRED',
  'PROVIDER_NOT_CONFIGURED', 'PROVIDER_VERIFICATION_FAILED', 'APPLE_REVOCATION_UNAVAILABLE',
  'VERIFICATION_EXPIRED', 'SIGN_IN_FAILED', 'SIGN_IN_BUSY', 'APPLE_VERIFICATION_REQUIRED',
  'DELETION_RECEIPT_INVALID', 'DELETION_STORAGE_UNAVAILABLE',
  'ENTRA_IDENTITY_REQUIRED', 'ENTRA_IDENTITY_BINDING_FAILED', 'MEMBER_NOT_REGISTERED',
  'PHONE_VERIFICATION_CODE_INVALID', 'PHONE_VERIFICATION_RATE_LIMITED',
  'TIMEOUT', 'NETWORK_ERROR', 'INVALID_RESPONSE', 'INTERNAL_ERROR',
]);

function failureCode(error: unknown) {
  const raw = (error as { code?: unknown } | null)?.code;
  // AppAuth can wrap several different failures in the same generic error.
  const message = error instanceof Error ? error.message : '';
  const native = /org\.openid\.appauth\.(general|oauthauthorization|oauthtoken) error (-?\d{1,4})\b/i.exec(message);
  if (native) return `appauth_${native[1].toLowerCase()}_${native[2]}`;
  if (/issuer mismatch/i.test(message)) return 'issuer_mismatch';
  if (/nonce mismatch/i.test(message)) return 'nonce_mismatch';
  if (/audience mismatch/i.test(message)) return 'audience_mismatch';
  if (/redirect uri mismatch/i.test(message)) return 'redirect_mismatch';
  if (/network request failed|timed out/i.test(message)) return 'network_error';
  return typeof raw === 'string' && knownCodes.has(raw) ? raw : 'unknown';
}

export function reportDeletionFailure(stage: Stage, method: DeletionMethod | 'none', error: unknown) {
  try {
    const code = failureCode(error);
    const api = error instanceof ApiError ? error : undefined;
    const status = api?.status ?? 0;
    const platform = Platform.OS;
    trackEvent('account_delete_failed', { stage, method, platform, code, status });
    // Only Core's server-generated Kestrel trace format, never a client or member ID.
    const trace = api?.correlationId;
    const reference = trace && /^[0-9A-V]{13}:[0-9A-F]{8}$/.test(trace) ? ` trace=${trace}` : '';
    const safe = new Error();
    safe.name = `AccountDeletion_${stage}_${code}`;
    reportError(`account_delete ${method} ${platform} status=${status}${reference}`, safe);
  } catch {
    // Telemetry must never affect deletion or sign-out.
  }
}
