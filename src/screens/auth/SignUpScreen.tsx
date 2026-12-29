import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { ChevronLeft, UserRound } from 'lucide-react-native';
import { ApiError, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import { warmUpApis } from '../../api/warmup';
import { deviceDialCode, tidyPhoneInput, withDialCode } from '../../auth/dialCode';
import { clearSocial, destination, resolveCode, resolveReviewCode, socialLogin, startReviewSignIn, Verified, wasCancelled } from '../../auth/interactive';
import { isExpiredSession, isInvalidCode, isUserAlreadyExists } from '../../auth/nativeAuthClient';
import { maskPhone, normalizePhone, PHONE_CODE_LENGTH, PHONE_RESEND_COOLDOWN_S, phoneProblem } from '../../auth/phone';
import { checkedContactEmailToken, completeEmailProof, PendingEmail, startEmailProof } from '../../auth/useEntraLogin';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { OlgaMark } from '../../components/OlgaMark';
import { OtpEntry, OtpFeedback } from '../../components/OtpEntry';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { SocialSignInButton } from '../../components/SocialSignInButton';
import { PRIVACY_URL, TERMS_URL } from '../../config/env';
import { useAuth } from '../../context/AuthContext';
import { openLink } from '../../errors/openLink';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, touchTarget } from '../../theme/typography';

type Intent = 'signup' | 'signin';
type Step = 'welcome' | 'methods' | 'contact' | 'code' | 'name' | 'verified';
type Decision = 'already' | 'missing';
const methods = Platform.OS === 'ios' ? (['apple', 'google'] as const) : (['google', 'apple'] as const);

function message(error: unknown) {
  if (error instanceof OtpFeedback) return error.message;
  if (isUserAlreadyExists(error)) return 'Use the sign-in method you used when you joined.';
  if (isInvalidCode(error)) return 'That code didn’t match. Try again.';
  if (isExpiredSession(error)) return 'That code expired. Request another code.';
  if (error instanceof ApiError) {
    if (error.code.startsWith('PHONE_') || error.code === 'MEMBER_PHONE_INVALID') return phoneProblem(error).message;
    if (error.code === 'REVIEW_CODE_INVALID') return 'That code didn’t match. Try again.';
    if (error.code === 'MEMBER_DELETION_PENDING') return 'Your account is being deleted. You can join again after deletion is complete.';
    if (error.code === 'MEMBER_NOT_ACTIVE') return 'This account is unavailable. Please contact Ol-ga support.';
    if (error.code === 'MEMBER_IDENTITY_ALREADY_LINKED' || error.status === 409)
      return 'This identity is already registered. Sign in using your original method.';
    if (error.code === 'PROVIDER_NOT_CONFIGURED') return 'This option is unavailable. Choose another method.';
    if (error.code === 'AUTH_RATE_LIMITED') return 'Too many attempts. Wait a minute and try again.';
    if (error.code === 'VERIFICATION_EXPIRED') return 'Verification expired. Please verify again.';
    if (error.status === 429) return phoneProblem(error).message;
  }
  return 'Couldn’t complete that step. Check your connection and try again.';
}

export function SignUpScreen() {
  const { completeLogin, notice, clearNotice } = useAuth();
  const { colors } = useTheme();
  const [step, setStep] = useState<Step>('welcome');
  const [intent, setIntent] = useState<Intent>('signup');
  const [phone, setPhone] = useState(false);
  const [contact, setContact] = useState('');
  const [name, setName] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [length, setLength] = useState(8);
  const [verified, setVerified] = useState<Verified>();
  const [decision, setDecision] = useState<Decision>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pending = useRef<PendingEmail | null>(null);
  const [review, setReview] = useState<Awaited<ReturnType<typeof startReviewSignIn>>>();
  const signup = intent === 'signup';
  const accountExists = decision === 'already';
  // The member's own country code, filled into the mobile box.
  const [dial] = useState(deviceDialCode);

  function reset(next: Step = 'methods') {
    setReview(undefined);
    pending.current = null;
    setDecision(undefined);
    setVerified(undefined);
    setName('');
    setContact('');
    setError('');
    setStep(next);
    if (verified?.provider === 'GOOGLE') void clearSocial();
  }

  function back() {
    if (lock.current) return;
    if (step === 'code') { setReview(undefined); pending.current = null; setStep('contact'); setError(''); }
    else reset(step === 'methods' ? 'welcome' : 'methods');
  }

  useEffect(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'welcome') return false;
      back();
      return true;
    });
    return () => handler.remove();
  });

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) {
      if (wasCancelled(e)) return;
      if (e instanceof ApiError && (e.code === 'VERIFICATION_EXPIRED'
        || (e.status === 409 && e.code !== 'PHONE_VERIFICATION_IN_PROGRESS'))) reset();
      setError(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function resolved(result: Verified) {
    setReview(undefined);
    pending.current = null;
    setVerified(result);
    setName(result.name?.trim().slice(0, 150) ?? '');
    setEditingName(false);
    const target = destination(intent, result.existing);
    if (target === 'finish') {
      setStep('verified');
      await completeLogin(result);
    } else if (target === 'name') setStep('name');
    else { setStep('methods'); setDecision(target); }
  }

  async function send() {
    const value = phone ? normalizePhone(withDialCode(contact, dial)) : contact.trim().toLowerCase();
    if (!value || (!phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)))
      throw new OtpFeedback(phone ? 'Include the country code, for example +60 12 345 6789.' : 'Enter a valid email address.');
    if (phone) {
      await coreApi.sendPhoneCode(value, { idempotencyKey: newIdempotencyKey() });
      setLength(PHONE_CODE_LENGTH);
    } else {
      const reviewChallenge = await startReviewSignIn(intent, value);
      if (reviewChallenge) {
        setReview(reviewChallenge);
        setLength(8);
        setContact(value);
        setStep('code');
        return;
      }
      const challenge = await startEmailProof(value);
      if (challenge.mode !== 'otp') throw new OtpFeedback('In-app email verification is unavailable. Choose another sign-in method.');
      pending.current = challenge.pending;
      setLength(challenge.codeLength);
    }
    setContact(value);
    setStep('code');
  }

  async function verify(code: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (review) {
        const result = await resolveReviewCode(review, contact, code);
        // The code field unmounts once we have a ticket. Show session errors on the retry screen.
        try { await resolved(result); }
        catch (e) {
          if (e instanceof ApiError && (e.code === 'VERIFICATION_EXPIRED' || e.status === 409)) reset();
          setError(message(e));
        }
        return;
      }
      const token = phone
        ? (await coreApi.checkPhoneCode(contact, code, { idempotencyKey: newIdempotencyKey() })).verification_token
        : checkedContactEmailToken(contact, (await completeEmailProof(pending.current!, code)).id_token);
      try { await resolved(await resolveCode(phone ? 'PHONE' : 'EMAIL', contact, token)); }
      catch (e) {
        if (e instanceof ApiError && e.status === 409) reset();
        else if (pending.current || phone) setStep(current => current === 'code' ? 'contact' : current);
        setError(message(e));
      }
    } catch (e) { throw new OtpFeedback(message(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  async function resend() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await send(); }
    catch (e) { throw new OtpFeedback(message(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  function choose(next: Intent) {
    clearNotice();
    warmUpApis();
    setIntent(next);
    reset();
  }

  const creating = step === 'name';
  const hasName = !!verified?.name?.trim();
  const reviewName = creating && hasName && !editingName;
  const title = step === 'welcome' ? 'Build your 150.' : step === 'contact' ? (phone ? 'Your mobile number' : 'Your email')
    : step === 'code' ? 'Enter your code' : creating && !hasName ? 'What should we call you?'
    : creating && editingName ? 'Edit your name'
    : step === 'verified' ? 'Welcome back' : signup ? 'Create your account' : 'Sign in';
  const field = [styles.input, { borderColor: colors.outline, color: colors.text, backgroundColor: colors.surface2 }];
  const hint = [styles.hint, { color: colors.muted }];
  // A box holding only the filled-in code is still empty.
  const empty = !(creating ? name : contact).trim() || (!creating && phone && contact.trim() === dial);
  return (
    <Screen contentStyle={styles.page}>
      {step !== 'welcome' && (
        <Pressable track="auth_back" accessibilityRole="button" accessibilityLabel="Back" disabled={busy} onPress={back}
          style={({ pressed }) => [styles.back, (pressed || busy) && styles.backDim]}>
          <ChevronLeft size={28} color={colors.text} strokeWidth={2} />
        </Pressable>
      )}
      <View style={styles.intro}>
        <View style={[styles.mark, { backgroundColor: colors.text }]}><OlgaMark size={36} color={colors.onInk} /></View>
        <Text style={[styles.brand, { color: colors.text }]}>Ol-ga</Text>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
        {step === 'welcome' && <Text style={hint}>Meet people who share your goals.</Text>}
        {step === 'contact' && <Text style={hint}>We’ll send a one-time verification code.</Text>}
        {step === 'code' && review && <Text style={hint}>Enter the 8-digit code provided for App Review.</Text>}
        {step === 'code' && !review && <Text style={hint}>We sent {length} digits to {phone ? maskPhone(contact) : contact.replace(/^(.).*@/, '$1•••@')}.</Text>}
        {step === 'verified' && <Text style={hint}>Identity verified</Text>}
        {(notice || error) && <Text accessibilityLiveRegion="polite" style={[hint, { color: error ? colors.danger : colors.text }]}>{error || notice}</Text>}
      </View>
      {step === 'welcome' && <>
        <Button track="auth_get_started" label="Get started" onPress={() => choose('signup')} />
        <Button track="auth_sign_in" label="Sign in" variant="secondary" onPress={() => choose('signin')} />
      </>}
      {step === 'methods' && <>
        {methods.map(provider => <SocialSignInButton key={provider} provider={provider} disabled={busy}
          onPress={() => run(async () => resolved(await socialLogin(provider === 'apple' ? 'APPLE' : 'GOOGLE')))} />)}
        <Text style={hint}>{busy ? 'Verifying…' : 'or'}</Text>
        {[Platform.OS === 'android', Platform.OS !== 'android'].map(isPhone =>
          <Button key={String(isPhone)} track={isPhone ? 'auth_phone' : 'auth_email'} variant="secondary" disabled={busy}
            label={isPhone ? 'Continue with mobile' : 'Continue with email'}
            onPress={() => { setPhone(isPhone); setContact(isPhone && dial ? dial + ' ' : ''); setError(''); setStep('contact'); }} />)}
        <Button track="auth_switch" variant="ghost" disabled={busy} label={signup ? 'Already a member? Sign in' : 'New to Ol-ga? Create account'}
          onPress={() => choose(signup ? 'signin' : 'signup')} />
      </>}
      {reviewName && <View style={styles.nameRow}>
        <Text style={[styles.name, { color: colors.text }]}>{name}</Text>
        <Button track="auth_edit_name" label="Edit name" variant="ghost" small disabled={busy} onPress={() => setEditingName(true)} />
      </View>}
      {((creating && !reviewName) || step === 'contact') && (
        <TextInput key={step} style={field} value={creating ? name : contact} editable={!busy} autoFocus
          placeholderTextColor={colors.muted} autoCorrect={false} autoCapitalize={creating ? 'words' : 'none'}
          accessibilityLabel={creating ? 'Full name' : title} placeholder={creating ? 'Full name' : phone ? '+60 12 345 6789' : 'you@example.com'}
          keyboardType={creating ? 'default' : phone ? 'phone-pad' : 'email-address'}
          autoComplete={creating ? 'name' : phone ? 'tel' : 'email'} maxLength={creating ? 150 : 254}
          onChangeText={creating ? setName : phone ? text => setContact(tidyPhoneInput(text, dial)) : setContact} returnKeyType="done"
          onSubmitEditing={() => { if (!creating) void run(send); }} />
      )}
      {creating && <Text style={hint}>
        People with your verified phone number or email can find you on Ol-ga. You can turn either option off in Profile under Who can see me.
      </Text>}
      {(creating || step === 'contact') && (
        <Button track={creating ? 'auth_create' : 'auth_send_code'} loading={busy} disabled={busy || empty}
          label={creating ? 'Create my account' : 'Send code'} onPress={() => run(creating ? () => completeLogin(verified!, name.trim()) : send)} />
      )}
      {step === 'code' && <OtpEntry codeLength={length} busyLabel="Verifying…" onSubmit={verify}
        reusableCode={!!review} onResend={review ? undefined : resend}
        onChangeEmail={back} changeLabel={phone ? 'Change number' : 'Change email'} resendCooldownS={phone ? PHONE_RESEND_COOLDOWN_S : undefined} />}
      {phone && step === 'code' && (
        <Button track="auth_switch_phone_method" label="Use another method" variant="ghost" disabled={busy}
          onPress={() => { if (!lock.current) reset(); }} />
      )}
      {step === 'verified' && verified && <>
        <Button track="auth_confirm_existing" label={name ? 'Continue as ' + name : 'Continue'} loading={busy} disabled={busy}
          onPress={() => run(() => completeLogin(verified))} />
        <Button track="auth_another" label="Use another account" variant="ghost" disabled={busy} onPress={() => reset()} />
      </>}
      {(step === 'welcome' || creating) && <Text style={hint}>
        {creating && 'By creating an account you agree to the '}
        <Text accessibilityRole="link" style={styles.link} onPress={() => openLink(TERMS_URL)}>Terms of use</Text>
        {creating ? ' and acknowledge the ' : '   ·   '}
        <Text accessibilityRole="link" style={styles.link} onPress={() => openLink(PRIVACY_URL)}>Privacy notice</Text>
      </Text>}
      <ConfirmDialog visible={!!decision} tone="info" icon={UserRound}
        title={accountExists ? 'You already have an account' : 'New to Ol-ga?'}
        message={accountExists ? 'We found your Ol-ga account. Sign in to pick up where you left off.' : 'There’s no account for these verified details. Create one without another code?'}
        primaryLabel={accountExists ? 'Sign in' : 'Create account'}
        onPrimary={() => { setDecision(undefined); setIntent(accountExists ? 'signin' : 'signup'); setStep(accountExists ? 'verified' : 'name'); }}
        secondaryLabel="Use another account" onSecondary={() => reset()} onDismiss={() => reset()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, gap: 12, paddingHorizontal: 24, paddingBottom: 32 },
  back: { alignSelf: 'flex-start', width: touchTarget, height: touchTarget, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
  backDim: { opacity: 0.5 },
  intro: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 14, paddingVertical: 28 },
  mark: { width: 66, height: 66, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  brand: { fontFamily: fonts.headingExtraBold, fontSize: 20 },
  title: { fontFamily: fonts.headingExtraBold, fontSize: 32, textAlign: 'center' },
  hint: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 18 },
  input: { borderWidth: 1, borderRadius: 16, padding: 16, fontSize: 17 },
  link: { textDecorationLine: 'underline' },
});
