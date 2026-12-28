import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from './Pressable';
import { OlgaSpinner } from './OlgaSpinner';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { Button } from './Button';
import { semibold } from '../theme/typography';

// Only copy authored by the verification flow should reach the screen.
export class OtpFeedback extends Error {}

type Props = {
  codeLength: number;
  // Resolves when verified; rejects with a message to show inline.
  onSubmit: (code: string) => Promise<void>;
  onResend?: () => Promise<void>;
  reusableCode?: boolean;
  onChangeEmail: () => void;
  // Email codes by default; the phone code overrides these.
  resendCooldownS?: number;
  changeLabel?: string;
  busyLabel?: string;
};

const RESEND_COOLDOWN_S = 30;

// In-app OTP entry (email, or phone). One field (not one box per digit) so paste and the
// keyboard's one-time-code suggestion fill it in a single step. The code lives
// only in this component's state: never stored or logged.
export function OtpEntry({
  codeLength,
  onSubmit,
  onResend,
  reusableCode = false,
  onChangeEmail,
  resendCooldownS = RESEND_COOLDOWN_S,
  changeLabel = 'Use a different email',
  busyLabel = 'Signing you in…',
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(onResend ? resendCooldownS : 0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function submit(value: string) {
    if (busy || value.length !== codeLength) return; // no duplicate submits
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (e) {
      setError(e instanceof OtpFeedback ? e.message : "Couldn't verify the code. Try again.");
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  function handleChange(text: string) {
    const digits = text.replace(/\D/g, '').slice(0, codeLength);
    setCode(digits);
    setError(null);
    if (digits.length === codeLength) submit(digits);
  }

  async function resend() {
    if (!onResend || busy || cooldown > 0) return;
    setBusy(true);
    setError(null);
    setCode('');
    try {
      await onResend();
      setCooldown(resendCooldownS);
    } catch (e) {
      setError(e instanceof OtpFeedback ? e.message : "Couldn't send a new code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <TextInput
        value={code}
        onChangeText={handleChange}
        autoFocus
        editable={!busy}
        keyboardType="number-pad"
        secureTextEntry={reusableCode}
        textContentType={reusableCode ? 'none' : 'oneTimeCode'}
        autoComplete={reusableCode ? 'off' : 'one-time-code'}
        maxLength={codeLength}
        placeholder={'•'.repeat(codeLength)}
        placeholderTextColor={colors.muted}
        style={styles.input}
        accessibilityLabel="Verification code"
      />
      {busy && (
        <View style={styles.row}>
          <OlgaSpinner color={colors.text} />
          <Text style={styles.sub}>{busyLabel}</Text>
        </View>
      )}
      {error && <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      <Button track="verify" label="Verify" onPress={() => submit(code)} disabled={busy || code.length !== codeLength} />
      <View style={styles.links}>
        {onResend && <Pressable track="otp_resend" onPress={resend} disabled={busy || cooldown > 0} hitSlop={8}>
          <Text style={[styles.link, (busy || cooldown > 0) && styles.linkDisabled]}>
            {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
          </Text>
        </Pressable>}
        <Pressable track="otp_change_contact" onPress={onChangeEmail} disabled={busy} hitSlop={8}>
          <Text style={[styles.link, busy && styles.linkDisabled]}>{changeLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    input: {
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 16,
      paddingVertical: 14,
      paddingHorizontal: 16,
      fontSize: 20,
      letterSpacing: 8,
      textAlign: 'center',
      color: colors.text,
      // Every text box in the app is white.
      backgroundColor: colors.surface,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    sub: { fontSize: 13, color: colors.muted },
    error: { fontSize: 13, color: colors.danger },
    links: { flexDirection: 'row', justifyContent: 'space-between' },
    link: { fontSize: 13, fontWeight: semibold, color: colors.text },
    linkDisabled: { color: colors.muted },
  });
