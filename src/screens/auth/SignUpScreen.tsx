import { CircleAlert, MailX, Phone, UserRound } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../components/Button';
import { ChatComposer } from '../../components/ChatComposer';
import { OtpEntry, OtpFeedback } from '../../components/OtpEntry';
import { OlgaMark } from '../../components/OlgaMark';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { Screen } from '../../components/Screen';
import { SocialSignInButton } from '../../components/SocialSignInButton';
import { ApiError } from '../../api/client';
import { warmUpApis } from '../../api/warmup';
import { PRIVACY_URL, TERMS_URL } from '../../config/env';
import { AccountDeletionPendingError, MemberRecoveryUnavailableError } from '../../auth/memberSession';
import { isExpiredSession, isInvalidCode, isUserAlreadyExists, NativeAuthError } from '../../auth/nativeAuthClient';
import { maskPhone, normalizePhone, PHONE_CODE_LENGTH, PHONE_RESEND_COOLDOWN_S, PhoneProofExpiredError, phoneProblem } from '../../auth/phone';
import { EntraProvider, isUserCancelledLogin } from '../../auth/useEntraLogin';
import { useAuth } from '../../context/AuthContext';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { showDialog } from '../../components/DialogHost';
import { openLink } from '../../errors/openLink';
import { trackTap } from '../../analytics/analytics';

type Step = 'email' | 'verifying' | 'otp' | 'name' | 'mobile' | 'phone' | 'sendingCode' | 'phoneOtp' | 'registering';

// One continuous chat, all on this same screen. No screen transition after
// login — the user comes back to exactly where they started, and the
// conversation just continues.
//   email:  email -> code -> name -> mobile -> text code -> in
//   phone:  mobile -> text code -> (name) -> in
export function SignUpScreen() {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const {
    login,
    startEmail,
    submitEmailCode,
    resendEmailCode,
    cancelEmail,
    skipEmail,
    startPhone,
    resendPhoneCode,
    submitPhoneCode,
    cancelPhone,
    completeOnboarding,
    logOut,
    needsOnboarding,
    notice,
    clearNotice,
  } = useAuth();
  // Already signed in to Entra but no Olga member yet (e.g. restored session
  // whose member was removed) -> only name + mobile are needed, no new email OTP.
  const [step, setStep] = useState<Step>(needsOnboarding ? 'name' : 'email');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  // Continue with Phone: the number is the sign-in, so there is no mobile question.
  const [viaPhone, setViaPhone] = useState(false);
  // The number's code was checked: the next step registers the member.
  const [phoneVerified, setPhoneVerified] = useState(false);
  // Outside the number field the phone is only ever shown masked.
  const [phoneShown, setPhoneShown] = useState('');
  // Keep the branded progress message useful while authentication and the
  // member lookup finish, without assuming the cause of a slow response.
  const [slowVerify, setSlowVerify] = useState(false);
  useEffect(() => {
    if (step !== 'verifying') {
      setSlowVerify(false);
      return;
    }
    const timer = setTimeout(() => setSlowVerify(true), 5000);
    return () => clearTimeout(timer);
  }, [step]);
  const [codeLength, setCodeLength] = useState(8);
  // Ignores repeated taps while a sign-in is already running.
  const inProgress = useRef(false);

  async function signIn(options: { loginHint?: string; provider?: EntraProvider }, shown: string) {
    if (inProgress.current) return;
    inProgress.current = true;
    clearNotice();
    warmUpApis(); // Core starts while the user signs in with Google/Apple
    setEmail(shown);
    setStep('verifying');
    try {
      const existingMember = await login(options);
      // Existing members go straight in (the navigator switches to the app).
      if (!existingMember) setStep('name');
    } catch (error) {
      // Safe to log: AppAuth error codes/messages carry no code or token values.
      const err = error as { code?: string; message?: string };
      console.warn(`Sign-in did not complete (${err.code ?? 'no code'}): ${err.message ?? ''}`);
      setEmail('');
      setStep('email');
      // Already signed out; the notice on the email step says why.
      if (error instanceof AccountDeletionPendingError) return;
      if (isIdentityMismatch(error)) {
        await showIdentityMismatch();
        return;
      }
      if (!isUserCancelledLogin(error)) {
        showDialog('Sign-in failed', 'Something went wrong signing you in. Please try again.', undefined, { icon: CircleAlert, tone: 'danger' });
      }
    } finally {
      inProgress.current = false;
    }
  }

  // Continue with Email: in-app code via Entra native auth for new and
  // existing customers alike; falls back to the Microsoft page only if the
  // tenant doesn't allow native auth yet.
  async function handleEmailSubmit(value: string) {
    if (inProgress.current) return;
    inProgress.current = true;
    clearNotice();
    warmUpApis(); // Core starts while the user fetches the code
    setEmail(value);
    setStep('verifying');
    let result;
    try {
      result = await startEmail(value.trim());
    } catch (error) {
      setEmail('');
      setStep('email');
      if (isUserAlreadyExists(error)) {
        inProgress.current = false;
        showDialog(
          'Use Google or Apple',
          'This email already has an Ol-ga account that does not sign in with a code. Continue with the option you used when you joined.',
          [
            { text: 'Continue with Google', onPress: () => handleProvider('google') },
            { text: 'Continue with Apple', onPress: () => handleProvider('apple') },
            { text: 'Use another email', style: 'cancel' },
          ],
          { icon: UserRound }
        );
        return;
      }
      showDialog(
        "Couldn't send a code",
        error instanceof NativeAuthError && error.code === 'network_error'
          ? 'Check your connection and try again.'
          : 'Something went wrong. Please try again.',
        undefined,
        { icon: MailX, tone: 'danger' }
      );
      inProgress.current = false;
      return;
    }
    inProgress.current = false;
    if (result.mode === 'browser') {
      signIn({ loginHint: value }, value);
      return;
    }
    setCodeLength(result.codeLength);
    setStep('otp');
  }

  async function handleCodeSubmit(code: string) {
    try {
      const existingMember = await submitEmailCode(code);
      if (!existingMember) setStep('name');
    } catch (error) {
      if (error instanceof AccountDeletionPendingError) {
        setEmail('');
        setStep('email');
        return;
      }
      if (error instanceof PhoneProofExpiredError || (error instanceof ApiError && error.code.startsWith('PHONE_VERIFICATION_'))) {
        setViaPhone(false); setPhoneVerified(false); setStep('name');
        showDialog('Verify your number again', 'Your mobile verification expired. We will send a new code.', undefined, { icon: Phone });
        return;
      }
      if (isIdentityMismatch(error)) {
        await showIdentityMismatch();
        return;
      }
      if (isInvalidCode(error)) throw new OtpFeedback("That code didn't work. Check it, or resend a new one.");
      if (isExpiredSession(error)) throw new OtpFeedback('That code has expired. Tap Resend code for a new one.');
      if (error instanceof NativeAuthError && error.code === 'network_error') {
        throw new OtpFeedback('No connection. Check your internet and try again.');
      }
      if (error instanceof ApiError) {
        setStep('email');
        if (error.code === 'MEMBER_LOOKUP_UNAVAILABLE') {
          showDialog('Could not check your account', 'Check your connection and sign in again.', undefined, { icon: CircleAlert, tone: 'danger' });
        } else {
          showDialog("Couldn't link your email", 'Please verify your email again and retry.', undefined, { icon: MailX, tone: 'danger' });
        }
        return;
      }
      throw new OtpFeedback("Couldn't verify the code. Try again.");
    }
  }

  async function handleResend() {
    try {
      setCodeLength(await resendEmailCode());
    } catch {
      throw new OtpFeedback("Couldn't send a new code. Try again.");
    }
  }

  function handleChangeEmail() {
    cancelEmail();
    setEmail('');
    setStep('email');
  }

  // Google / Apple go through the same Entra user flow (domain_hint), not a
  // direct provider SDK.
  function handleProvider(provider: EntraProvider) {
    signIn({ provider }, provider === 'google' ? 'Continue with Google' : 'Continue with Apple');
  }

  // Back to the first question, forgetting everything typed.
  function startOver() {
    cancelPhone();
    setName('');
    setEmail('');
    setViaPhone(false);
    setPhoneVerified(false);
    setPhoneShown('');
    setStep('email');
  }

  function isIdentityMismatch(error: unknown) {
    return error instanceof ApiError &&
      (error.code === 'MEMBER_IDENTITY_ALREADY_REGISTERED' || error.code === 'MEMBER_IDENTITY_ALREADY_LINKED' || error.code === 'RESOURCE_CONFLICT');
  }

  async function showIdentityMismatch() {
    await logOut();
    startOver();
    showDialog(
      'Email and mobile number do not match',
      'The email and mobile number you entered do not match the registered account. Please sign in with your registered email or mobile number, or contact support if your details have changed.',
      undefined,
      { icon: UserRound, tone: 'danger' }
    );
  }

  async function handleSkipEmail() {
    if (!phoneVerified || inProgress.current) return;
    inProgress.current = true;
    try {
      await skipEmail();
      setEmail('');
      setStep('name');
    } catch {
      showDialog('Could not continue', 'Please try again.', undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      inProgress.current = false;
    }
  }

  function handleSkipMobile(enteredName = name) {
    cancelPhone();
    setPhoneShown('');
    register(enteredName);
  }

  function handleUsePhone() {
    clearNotice();
    setViaPhone(true);
    setStep('phone');
  }

  function handleUseEmail() {
    cancelPhone();
    setViaPhone(false);
    setPhoneShown('');
    setStep('email');
  }

  // The number box of both paths: texts a code to the number.
  async function handlePhoneSubmit(value: string) {
    if (inProgress.current) return;
    const phone = normalizePhone(value);
    if (!phone) {
      showDialog('Check your number', 'Please include your country code, e.g. +60 12 345 6789.', undefined, { icon: Phone });
      return;
    }
    inProgress.current = true;
    clearNotice();
    warmUpApis(); // Core starts while the user waits for the text
    const back = step;
    setPhoneShown(maskPhone(phone));
    setStep('sendingCode');
    try {
      await startPhone(phone);
      setStep('phoneOtp');
    } catch (error) {
      setPhoneShown('');
      setStep(back);
      showDialog("Couldn't send a code", phoneProblem(error).message, undefined, { icon: Phone, tone: 'danger' });
    } finally {
      inProgress.current = false;
    }
  }

  async function handlePhoneCodeSubmit(code: string) {
    try {
      const existingMember = await submitPhoneCode(code, viaPhone ? 'signIn' : 'verify');
      if (viaPhone) {
        // Existing members go straight in (the navigator switches to the app).
        if (!existingMember) {
          setPhoneVerified(true);
          setStep('email');
        }
        return;
      }
      // Signed in by email: the number is verified, so register now.
      setPhoneVerified(true);
      register(name);
    } catch (error) {
      if (error instanceof AccountDeletionPendingError) {
        startOver();
        return;
      }
      const problem = phoneProblem(error);
      if (problem.restart) {
        setPhoneShown('');
        setStep(viaPhone ? 'phone' : 'mobile');
        showDialog('Verify your number again', problem.message, undefined, { icon: Phone });
        return;
      }
      throw new OtpFeedback(problem.message);
    }
  }

  async function handlePhoneResend() {
    try {
      await resendPhoneCode();
    } catch (error) {
      throw new OtpFeedback(phoneProblem(error).message);
    }
  }

  function handleChangeNumber() {
    cancelPhone();
    setPhoneShown('');
    setStep(viaPhone ? 'phone' : 'mobile');
  }

  function handleNameSubmit(value: string) {
    setName(value);
    // By phone the number is already verified; by email it is asked next.
    if (phoneVerified) register(value);
    else setStep('mobile');
  }

  async function register(value: string) {
    setStep('registering');
    try {
      await completeOnboarding(value.trim());
    } catch (error) {
      if (error instanceof AccountDeletionPendingError) {
        startOver();
        return;
      }
      if (isIdentityMismatch(error)) {
        await showIdentityMismatch();
        return;
      }
      if (error instanceof MemberRecoveryUnavailableError) {
        // Registered on another device / before a reinstall; retrying can't
        // help until the backend can look the member up, so sign out.
        showDialog('Already registered', 'This email or mobile number is already on Ol-ga. Please contact Ol-ga support.', undefined, {
          icon: UserRound,
        });
        await logOut();
        startOver();
        return;
      }
      const problem = phoneProblem(error);
      if (problem.restart) {
        // The text-message proof ran out or was refused: verify the number again.
        setPhoneVerified(false);
        setPhoneShown('');
        setStep(viaPhone ? 'phone' : 'mobile');
        showDialog('Verify your number again', problem.message, undefined, { icon: Phone });
        return;
      }
      // Same name and proof on the next try, so no second member is created.
      setStep('name');
      // Signing up by email, the mobile is optional: let it be left out
      // rather than failing again the same way.
      const skipMobile = !viaPhone && !!phoneShown
        ? [{ text: 'Skip mobile', onPress: () => handleSkipMobile(value) }]
        : [];
      showDialog("Couldn't create your profile", 'Please check your connection and try again.', [...skipMobile, { text: 'OK' }], {
        icon: CircleAlert,
        tone: 'danger',
      });
    }
  }

  const settingUp = step === 'name' || step === 'mobile' || step === 'registering'
    || (!viaPhone && (step === 'sendingCode' || step === 'phoneOtp'));
  // 5 steps in all: sign-in (1), your details (2), then work, goals and
  // intent in the setup chat after the account is created (3 to 5).
  const activeStage = settingUp ? 2 : 1;
  const stepCopy: Record<Step, string> = {
    email: viaPhone && phoneVerified ? 'Let’s verify your email to secure your account.' : 'Hi, I’m Ol-ga. What’s your work email?',
    verifying: slowVerify ? 'Still signing you in to Ol-ga. Thanks for waiting…' : 'Signing you in to Ol-ga…',
    otp: email ? `I sent a ${codeLength}-digit code to ${email}. Enter it below.` : `Enter the ${codeLength}-digit code I sent you.`,
    phone: 'What’s your mobile number? Include the country code and I’ll text you a code.',
    name: 'What’s the full name you use professionally?',
    mobile: `Nice to meet you, ${name.trim().split(/\s+/)[0] || 'there'}. What’s your mobile number? Include the country code.`,
    sendingCode: 'I’m sending your code…',
    phoneOtp: `I sent a ${PHONE_CODE_LENGTH}-digit code to ${phoneShown}. Enter it below.`,
    registering: 'I’m setting up your account…',
  };

  return (
    <Screen contentStyle={[styles.page, { paddingBottom: Math.max(bottom, 14) + 10 }]}>
      <View style={styles.header}>
        <View style={styles.topline}>
          <View style={styles.mark}>
            <OlgaMark size={27} color={colors.onInk} />
          </View>
          <View style={styles.headerText}>
            <Text style={styles.logo} accessibilityRole="header">Ol-ga</Text>
            <Text style={styles.stage}>{settingUp ? 'Setting up your account · about 3 min' : 'Sign in or create an account'}</Text>
          </View>
          {settingUp && <Text style={styles.count}>{activeStage} of 5</Text>}
        </View>
        <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {[1, 2, 3, 4, 5].map(stage => <View key={stage} style={[styles.segment, stage <= activeStage && styles.segmentActive]} />)}
        </View>
      </View>

      <View style={[styles.conversation, step === 'verifying' && styles.signInProgress]}>
        {step === 'verifying' && (
          <View style={styles.signInBrand} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <OlgaMark size={64} color={colors.text} />
            <Text style={styles.tagline}>Build your 150.</Text>
          </View>
        )}
        <View style={[styles.bubble, step === 'verifying' && styles.progressBubble]}>
          {step === 'verifying' && <OlgaSpinner color={colors.text} />}
          <Text style={styles.prompt} accessibilityLiveRegion="polite">{stepCopy[step]}</Text>
        </View>
        {notice !== null && step === 'email' && (
          <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text>
        )}
      </View>

      {step === 'email' && (
        <>
          <ChatComposer placeholder="you@example.com" submitLabel="Send code" inputLabel="Work email" keyboardType="email-address" onSubmit={handleEmailSubmit} />
          <View style={styles.divider} />
          <SocialSignInButton provider="google" onPress={() => handleProvider('google')} />
          <SocialSignInButton provider="apple" onPress={() => handleProvider('apple')} />
          {phoneVerified ? (
            <Button track="skip_email" label="Skip for now" variant="ghost" onPress={handleSkipEmail} />
          ) : (
            <Button track="use_mobile_number" label="Use mobile number" variant="ghost" onPress={handleUsePhone} />
          )}
          {/* Accepted before any account exists, whichever way they sign in. */}
          <Text style={styles.legal}>
            By continuing, you agree to Ol-ga's{' '}
            <Text style={styles.legalLink} onPress={() => { trackTap('terms'); openLink(TERMS_URL); }} accessibilityRole="link">
              Terms of use
            </Text>{' '}
            and{' '}
            <Text style={styles.legalLink} onPress={() => { trackTap('privacy'); openLink(PRIVACY_URL); }} accessibilityRole="link">
              Privacy notice
            </Text>
            .
          </Text>
        </>
      )}
      {step === 'otp' && (
        <OtpEntry
          codeLength={codeLength}
          onSubmit={handleCodeSubmit}
          onResend={handleResend}
          onChangeEmail={handleChangeEmail}
        />
      )}
      {step === 'phone' && (
        <>
          <ChatComposer placeholder="+60 12 345 6789" submitLabel="Send code" inputLabel="Mobile number" keyboardType="phone-pad" onSubmit={handlePhoneSubmit} />
          <Text style={styles.legal}>
            <Text style={styles.legalLink} onPress={() => { trackTap('use_email'); handleUseEmail(); }} accessibilityRole="link">
              Use email instead
            </Text>
          </Text>
        </>
      )}
      {step === 'phoneOtp' && (
        <OtpEntry
          codeLength={PHONE_CODE_LENGTH}
          onSubmit={handlePhoneCodeSubmit}
          onResend={handlePhoneResend}
          onChangeEmail={handleChangeNumber}
          resendCooldownS={PHONE_RESEND_COOLDOWN_S}
          changeLabel="Use a different number"
          busyLabel="Checking your code…"
        />
      )}
      {step === 'phoneOtp' && !viaPhone && (
        <Button track="skip_mobile_code" label="Skip for now" variant="ghost" onPress={() => handleSkipMobile()} />
      )}
      {step === 'name' && <ChatComposer placeholder="Your name" submitLabel="Continue" inputLabel="Full name" onSubmit={handleNameSubmit} />}
      {step === 'mobile' && (
        <>
          <ChatComposer placeholder="+60 12 345 6789" submitLabel="Send code" inputLabel="Mobile number" keyboardType="phone-pad" onSubmit={handlePhoneSubmit} />
          <Button track="skip_mobile" label="Skip for now" variant="ghost" onPress={() => handleSkipMobile()} />
        </>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { flexGrow: 1, gap: 10 },
    header: { gap: 10, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    topline: { flexDirection: 'row', gap: 10, alignItems: 'center' },
    mark: { width: 39, height: 39, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ink },
    headerText: { flex: 1, gap: 2 },
    logo: { fontFamily: fonts.headingExtraBold, fontWeight: semibold, fontSize: 16, color: colors.text },
    stage: { fontSize: typeSize.caption, color: colors.muted },
    count: { fontSize: 12, color: colors.muted },
    progress: { flexDirection: 'row', gap: 4 },
    segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.progressTrack },
    segmentActive: { backgroundColor: colors.accent },
    conversation: { marginTop: 'auto', paddingTop: 18, gap: 8 },
    bubble: { alignSelf: 'flex-start', maxWidth: '90%', paddingHorizontal: 13, paddingVertical: 11, backgroundColor: colors.surface2, borderRadius: 16, borderTopLeftRadius: 4 },
    signInProgress: { flex: 1, marginTop: 0, alignItems: 'center', justifyContent: 'center' },
    signInBrand: { alignItems: 'center', gap: 12, marginBottom: 16 },
    tagline: { fontSize: typeSize.supporting, color: colors.muted },
    progressBubble: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: '100%' },
    prompt: { fontSize: typeSize.body, lineHeight: 20, color: colors.text, flexShrink: 1 },
    notice: { color: colors.text, backgroundColor: colors.surface2, padding: 12, borderRadius: 12, fontSize: typeSize.supporting },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 2 },
    legal: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center', marginTop: 4 },
    legalLink: { color: colors.text, fontWeight: semibold, textDecorationLine: 'underline' },
  });
