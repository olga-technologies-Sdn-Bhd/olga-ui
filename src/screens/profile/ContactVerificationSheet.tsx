import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { ContactProvider, MemberContactProof, Profile } from '../../api/types';
import { PendingEmail, checkedContactEmailToken, completeEmailProof, startEmailProof } from '../../auth/useEntraLogin';
import { isExpiredSession, isInvalidCode, isUserAlreadyExists, NativeAuthError } from '../../auth/nativeAuthClient';
import { normalizeEmail } from '../../auth/memberSession';
import { normalizePhone, PHONE_CODE_LENGTH, PHONE_RESEND_COOLDOWN_S, phoneProblem, withPhoneRetries } from '../../auth/phone';
import { DeletionMethod, reportDeletionFailure } from '../../errors/deletionReports';
import { socialOwnershipProof, wasCancelled } from '../../auth/interactive';
import { useAuth } from '../../context/AuthContext';
import type { DeletionProof } from '../../api/types';
import { SocialSignInButton } from '../../components/SocialSignInButton';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { ChatComposer } from '../../components/ChatComposer';
import { OtpEntry, OtpFeedback } from '../../components/OtpEntry';
import { useTheme } from '../../theme/ThemeContext';

type Props = {
  provider: ContactProvider;
  profile: Profile;
  onClose: () => void;
  onSaved?: (profile: Profile, provider: ContactProvider, value: string) => Promise<void>;
  onConfirmed?: (proof: DeletionProof) => Promise<void>;
};
type Challenge = { provider: ContactProvider; value: string; codeLength: number; email?: PendingEmail };
type Step = 'current' | 'contact' | 'save';

const contactName = (provider: ContactProvider) => provider === 'EMAIL' ? 'email address' : 'mobile number';
const contactLabel = (provider: ContactProvider) => provider === 'EMAIL' ? 'Email address' : 'Mobile number';

// An email that Entra has neither as an email-code sign-in nor free for sign-up
// was registered through Google or Apple sign-in: verify it the same way.
const linkedProvider = (email: string): 'GOOGLE' | 'APPLE' => (/@privaterelay\.appleid\.com$/i.test(email) ? 'APPLE' : 'GOOGLE');

function verificationMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'PROVIDER_NOT_CONFIGURED': return 'This sign-in method is temporarily unavailable. Please try again later.';
      case 'PROVIDER_VERIFICATION_FAILED': return 'We could not verify your account. Please try again.';
      case 'SESSION_CHANGED': return 'Your session changed. Sign in again before deleting your account.';
      case 'ENTRA_IDENTITY_REQUIRED': return 'Sign in again to verify your identity, or use a registered mobile number.';
      case 'ENTRA_IDENTITY_BINDING_FAILED':
      case 'CONTACT_ACCOUNT_MISMATCH': return 'The registered contact you verified does not belong to this account. Please start over.';
      case 'MEMBER_IDENTITY_ALREADY_REGISTERED':
      case 'MEMBER_IDENTITY_ALREADY_LINKED':
      case 'RESOURCE_CONFLICT': return 'This email or mobile number is already linked to another account. Use a different contact.';
      case 'RESOURCE_VERSION_CONFLICT': return 'Your account details changed. Close this sheet and open it again to refresh your profile.';
      case 'CONTACT_VERIFICATION_REQUIRED': return 'Your contact verification expired or could not be confirmed. Please verify again.';
      case 'EMAIL_VERIFICATION_REQUIRED': return 'Your email verification expired or could not be confirmed. Please start over.';
      default: return phoneProblem(error).message;
    }
  }
  if (isInvalidCode(error)) return 'That code did not work. Check it or request a new one.';
  if (isExpiredSession(error)) return 'That code expired. Request a new one.';
  if (error instanceof NativeAuthError) {
    if (error.code === 'contact_email_mismatch') return 'Use the same account and email address you registered with Ol-ga.';
    if (error.code === 'missing_verified_email' || error.code === 'missing_id_token')
      return 'Sign-in did not return a verified email. Try again or use a registered mobile number.';
  }
  return 'Verification could not be completed. Please try again.';
}

export function ContactVerificationSheet({ provider, profile, onClose, onSaved, onConfirmed }: Props) {
  const { social: signedInSocial, email: savedEmail, mobile } = useAuth();
  const [linkedSocial, setLinkedSocial] = useState<'GOOGLE' | 'APPLE' | null>(null);
  const social = signedInSocial ?? linkedSocial;
  const { colors } = useTheme();
  const sources: ContactProvider[] = [];
  if (profile.email_verified === true || onConfirmed && profile.email_hint) sources.push('EMAIL');
  if (profile.phone_verified === true || onConfirmed && profile.phone_hint) sources.push('PHONE');
  const preferred = onConfirmed ? (savedEmail ? 'EMAIL' : mobile ? 'PHONE' : provider) : provider === 'EMAIL' ? 'PHONE' : 'EMAIL';
  const [source, setSource] = useState<ContactProvider>(sources.includes(preferred) ? preferred : sources[0] ?? provider);
  const [step, setStep] = useState<Step>('current');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const method = useRef<DeletionMethod>('email');
  const currentProof = useRef<DeletionProof | null>(null);
  const targetProof = useRef<MemberContactProof | null>(null);
  const requestKey = useRef(newIdempotencyKey());
  const target = step === 'current' ? source : provider;
  const existingHint = provider === 'EMAIL' ? profile.email_hint : profile.phone_hint;
  const verified = provider === 'EMAIL' ? profile.email_verified : profile.phone_verified;
  const action = existingHint ? (verified ? 'Change' : 'Verify') : 'Add';

  function reset() {
    currentProof.current = null;
    targetProof.current = null;
    requestKey.current = newIdempotencyKey();
    setChallenge(null);
    setError(null);
    setStep('current');
  }

  async function save() {
    const current = currentProof.current;
    if (onConfirmed && current) { await onConfirmed(current); return; }
    const contact = targetProof.current;
    if (!current || !contact) return;
    const result = await withPhoneRetries(timeoutMs => coreApi.updateContactIdentity(
      { current, contact }, profile.etag, { timeoutMs, idempotencyKey: requestKey.current }
    ));
    // There is no contact or token persistence in this sheet.
    currentProof.current = null;
    targetProof.current = null;
    await onSaved?.(result, provider, contact.value);
  }

  async function acceptProof(proof: MemberContactProof) {
    setChallenge(null);
    if (onConfirmed) {
      currentProof.current = proof;
      setStep('save');
      await onConfirmed(proof);
      return;
    }
    if (step === 'current') {
      currentProof.current = proof;
      setStep('contact');
      return;
    }
    targetProof.current = proof;
    setStep('save');
    await save();
  }

  async function start(value: string, kind: ContactProvider) {
    method.current = kind === 'PHONE' ? 'phone' : 'email';
    if (kind === 'PHONE') {
      const phone = normalizePhone(value);
      if (!phone) throw new OtpFeedback('Enter a mobile number including its country code.');
      const idempotencyKey = newIdempotencyKey();
      await withPhoneRetries(timeoutMs => coreApi.sendPhoneCode(phone, { timeoutMs, idempotencyKey }));
      setChallenge({ provider: kind, value: phone, codeLength: PHONE_CODE_LENGTH });
      return;
    }
    const email = normalizeEmail(value);
    if (!email.includes('@')) throw new OtpFeedback('Enter a valid email address.');
    let result: Awaited<ReturnType<typeof startEmailProof>>;
    try {
      result = await startEmailProof(email);
    } catch (err) {
      if (step !== 'current' || !isUserAlreadyExists(err)) throw err;
      const linked = linkedProvider(email);
      setLinkedSocial(linked);
      throw new OtpFeedback(`This email signs in with ${linked === 'APPLE' ? 'Apple' : 'Google'}. Continue with ${linked === 'APPLE' ? 'Apple' : 'Google'} to verify it.`);
    }
    if (result.mode !== 'otp') throw new OtpFeedback('In-app verification is unavailable. Try another registered method.');
    setChallenge({ provider: kind, value: email, codeLength: result.codeLength, email: result.pending });
  }

  async function run(action: () => Promise<void>, otpFeedback = false) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      const verifying = onConfirmed && !currentProof.current;
      if (wasCancelled(err)) return;
      if (onConfirmed && !(err instanceof OtpFeedback))
        reportDeletionFailure(verifying ? 'verification' : 'submit', method.current, err);
      let message = err instanceof OtpFeedback ? err.message : verificationMessage(err);
      if (social && err instanceof ApiError && err.code === 'CONTACT_ACCOUNT_MISMATCH')
        message = 'Choose the account you used to join Ol-ga.';
      if (isUserAlreadyExists(err)) message = 'Use the same method you used when you joined.';
      // Core sends this both for another member's account and for this member's own
      // email joined through a different sign-in, so name neither.
      if (social && step === 'current' && err instanceof ApiError && err.code === 'MEMBER_IDENTITY_ALREADY_LINKED') {
        const name = social === 'APPLE' ? 'Apple' : 'Google';
        message = `Ol-ga couldn't match this ${name} account to yours. Choose the ${name} account you joined with, or contact the Ol-ga team.`;
      }
      if (err instanceof ApiError && err.code === 'APPLE_REVOCATION_UNAVAILABLE')
        message = 'Apple could not confirm disconnection. Please verify again.';
      if (err instanceof ApiError && ['VERIFICATION_EXPIRED', 'PROVIDER_VERIFICATION_FAILED', 'APPLE_REVOCATION_UNAVAILABLE',
        'PHONE_VERIFICATION_INVALID', 'CONTACT_ACCOUNT_MISMATCH'].includes(err.code)) {
        reset();
        if (err.code === 'VERIFICATION_EXPIRED') message = 'Verification expired. Please verify again.';
      }
      if (onConfirmed && currentProof.current && err instanceof ApiError) {
        if (err.code === 'DELETION_STORAGE_UNAVAILABLE') {
          message = 'Your device could not save a private receipt. No request was sent. Unlock the device and try again.';
        } else if (err.code === 'INVALID_RESPONSE' || err.code === 'PRIVACY_REQUEST_ALREADY_OPEN' || err.status === 0) {
          message = 'We could not confirm whether deletion started. Retry deletion to send the same request again.';
        }
        if (['SESSION_CHANGED', 'CONTACT_VERIFICATION_REQUIRED', 'EMAIL_VERIFICATION_REQUIRED', 'CONTACT_ACCOUNT_MISMATCH',
          'ENTRA_IDENTITY_REQUIRED', 'ENTRA_IDENTITY_BINDING_FAILED'].includes(err.code)) {
          reset();
        }
        setError(err.correlationId ? `${message} Reference: ${err.correlationId}` : message);
      } else {
        setError(message);
      }
      if (otpFeedback) throw new OtpFeedback(message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitCode(code: string) {
    if (!challenge) return;
    const { provider: kind, value, email } = challenge;
    await run(async () => {
      let token: string;
      if (email) {
        token = checkedContactEmailToken(value, (await completeEmailProof(email, code)).id_token);
      } else {
        const idempotencyKey = newIdempotencyKey();
        const response = await withPhoneRetries(timeoutMs => coreApi.checkPhoneCode(value, code, { timeoutMs, idempotencyKey }));
        token = response.verification_token;
      }
      await acceptProof({ provider: kind, value, verification_token: token });
    }, true);
  }

  const saved = target === 'EMAIL' ? savedEmail : mobile;
  const subtitle = onConfirmed ? 'Verify your identity to finish deleting this account. You will be signed out.' : step === 'current'
    ? 'First, verify the account you signed in with.'
    : step === 'contact'
      ? `Now verify the ${contactName(provider)} you want to save.`
      : 'Both contacts have been verified. Save your account details.';

  return (
    <BottomSheet visible onClose={() => { if (!busyRef.current) onClose(); }} title={onConfirmed ? 'Confirm account deletion' : `${action} ${contactName(provider)}`} subtitle={subtitle}>
      {social && step === 'current' ? (
        <SocialSignInButton provider={social === 'APPLE' ? 'apple' : 'google'} disabled={busy} onPress={() => run(async () => {
          method.current = social === 'APPLE' ? 'apple' : 'google';
          currentProof.current = await socialOwnershipProof(social);
          if (onConfirmed) {
            setStep('save');
            await onConfirmed(currentProof.current);
          } else setStep('contact');
        })} />
      ) : sources.length === 0 && !social ? (
        <Text style={{ color: colors.text }}>Sign in again using a registered contact to verify ownership of this account.</Text>
      ) : step === 'save' ? (
        <Button track="save_verified_contact" label={onConfirmed ? 'Retry deletion' : 'Save contact'} loading={busy} disabled={busy} onPress={() => run(save)} />
      ) : challenge ? (
        <OtpEntry
          key={`${step}-${challenge.provider}`}
          codeLength={challenge.codeLength}
          onSubmit={submitCode}
          onResend={() => run(() => start(challenge.value, challenge.provider), true)}
          onChangeEmail={() => { if (!busyRef.current) { setChallenge(null); setError(null); } }}
          resendCooldownS={challenge.provider === 'PHONE' ? PHONE_RESEND_COOLDOWN_S : undefined}
          changeLabel="Use a different contact"
          busyLabel="Checking your code…"
        />
      ) : (
        <View style={{ gap: 10 }}>
          {step === 'current' && sources.length > 1 && sources.map(kind => (
            <Button key={kind} track={`verify_existing_${kind.toLowerCase()}`} small label={`Verify registered ${contactName(kind)}`} variant={source === kind ? 'primary' : 'secondary'} disabled={busy} onPress={() => { setSource(kind); setError(null); }} />
          ))}
          {onConfirmed && saved ? (
            <Button track="verify_saved_contact" label={'Send code to ' + (target === 'EMAIL' ? profile.email_hint ?? 'my email' : profile.phone_hint ?? 'my phone')}
              disabled={busy} onPress={() => run(() => start(saved, target))} />
          ) : <ChatComposer disabled={busy} key={`${step}-${target}`} placeholder={target === 'EMAIL' ? 'you@example.com' : '+60 12 345 6789'} inputLabel={contactLabel(target)} keyboardType={target === 'EMAIL' ? 'email-address' : 'phone-pad'} submitLabel="Verify" onSubmit={value => run(() => start(value, target))} />}
        </View>
      )}
      {error && <Text style={{ color: colors.danger }} accessibilityLiveRegion="polite">{error}</Text>}
      {step !== 'current' && <Button track="restart_contact_verification" label="Start over" variant="ghost" disabled={busy} onPress={reset} />}
      <Button track="cancel_contact_verification" label="Cancel" variant="ghost" disabled={busy} onPress={onClose} />
    </BottomSheet>
  );
}
