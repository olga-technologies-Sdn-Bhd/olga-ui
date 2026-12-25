import { StyleSheet, Text, TextInput, View } from 'react-native';
import { radius } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { cleanIntentText, INTENT_TEXT_MAX, INTENT_TEXT_RAW_MAX, intentLengthMessage, normalizeIntentText } from '../utils/intentText';

const COPY = {
  want: {
    label: 'What you’re looking for',
    help: 'Describe who you want to meet, their industry or expertise, and what you hope to achieve.',
    example: 'Connect with manufacturing leaders interested in AI automation to reduce operating costs.',
  },
  offer: {
    label: 'What you offer',
    help: 'Describe your expertise, who you can help, and the value you can bring to others.',
    example: 'I help small businesses automate their operations and improve productivity through AI.',
  },
};

type Props = {
  kind: keyof typeof COPY;
  value: string;
  onChangeText: (value: string) => void;
  editable?: boolean;
  autoFocus?: boolean;
  label?: string;
};

export function IntentTextInput({ kind, value, onChangeText, editable = true, autoFocus, label }: Props) {
  const { colors } = useTheme();
  const copy = COPY[kind];
  const length = normalizeIntentText(value).length;
  const valid = cleanIntentText(value) !== null;
  const invalid = value.length > 0 && !valid;
  const messageColor = invalid ? colors.danger : colors.muted;

  return (
    <View style={styles.group}>
      <Text style={[styles.help, { color: colors.muted }]}>{copy.help}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        editable={editable}
        autoFocus={autoFocus}
        multiline
        maxLength={INTENT_TEXT_RAW_MAX}
        placeholder={copy.example}
        placeholderTextColor={colors.muted}
        accessibilityLabel={label ?? copy.label}
        accessibilityHint={copy.help}
        style={[
          styles.input,
          { color: colors.text, backgroundColor: colors.surface, borderColor: invalid ? colors.danger : colors.outline },
          !editable && styles.locked,
        ]}
      />
      <View style={styles.footer}>
        <Text style={[styles.message, { color: messageColor }]} accessibilityLiveRegion="polite">
          {intentLengthMessage(value)}
        </Text>
        <Text style={[styles.counter, { color: length > INTENT_TEXT_MAX ? colors.danger : colors.muted }]} accessibilityLabel={`${length} of ${INTENT_TEXT_MAX} characters`}>
          {length.toLocaleString()} / {INTENT_TEXT_MAX.toLocaleString()}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  help: { fontSize: 13, lineHeight: 19 },
  input: { borderWidth: 1, borderRadius: radius.md, padding: 12, minHeight: 100, fontSize: 14, lineHeight: 20, textAlignVertical: 'top' },
  locked: { opacity: 0.75 },
  footer: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  message: { flex: 1, fontSize: 12, lineHeight: 17 },
  counter: { fontSize: 12, lineHeight: 17 },
});
