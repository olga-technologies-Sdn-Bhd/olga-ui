import { useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from './Pressable';
import { ChevronLeft, Mic, Paperclip, SendHorizontal } from 'lucide-react-native';
import { formatDuration } from '../chat/attachments';
import { useTheme } from '../theme/ThemeContext';
import { touchTarget, typeSize } from '../theme/typography';
import { Button } from './Button';

type Props = {
  placeholder: string;
  inputLabel?: string;
  submitLabel?: string;
  clearOnSubmit?: boolean;
  onSubmit: (value: string) => void;
  keyboardType?: 'default' | 'phone-pad' | 'email-address';
  // Controlled text (e.g. quick replies fill it); uncontrolled when omitted.
  value?: string;
  onChangeText?: (value: string) => void;
  disabled?: boolean;
  maxLength?: number;
  // A paperclip on the left (photo, PDF).
  onAttach?: () => void;
  // Hold the mic to record a voice note: start on press, finish on release
  // (cancelled when slid left). recordingMs: shown while recording.
  onRecordStart?: () => void;
  onRecordEnd?: (cancelled: boolean) => void;
  recordingMs?: number | null;
};

// How far left a held mic slides before letting go cancels the note.
const CANCEL_SLIDE = 90;

// A single composer frame groups the existing attachment, input and send controls.
export function ChatComposer({
  placeholder,
  inputLabel,
  submitLabel,
  clearOnSubmit = true,
  onSubmit,
  keyboardType = 'default',
  value: controlledValue,
  onChangeText,
  disabled,
  maxLength,
  onAttach,
  onRecordStart,
  onRecordEnd,
  recordingMs = null,
}: Props) {
  const [ownValue, setOwnValue] = useState('');
  const value = controlledValue ?? ownValue;
  const setValue = onChangeText ?? setOwnValue;
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, paddingHorizontal: 3, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.surface },
        form: { gap: 12 },
        formLabel: { fontSize: typeSize.supporting, color: colors.text, fontWeight: '600' },
        formInput: { flex: 0, minHeight: touchTarget, borderRadius: 12 },
        disabled: { opacity: 0.5 },
        input: {
          flex: 1,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 999,
          paddingVertical: 12,
          paddingHorizontal: 14,
          backgroundColor: colors.surface,
          fontSize: typeSize.body,
          color: colors.text,
        },
        embeddedInput: { minHeight: touchTarget, borderWidth: 0, paddingVertical: 8, paddingHorizontal: 8, backgroundColor: 'transparent' },
        // A soft, deliberate near-black rather than the brand accent — a
        // distinct "send" affordance, not another brand-colored button.
        send: {
          width: touchTarget,
          height: touchTarget,
          borderRadius: 12,
          backgroundColor: colors.ink,
          alignItems: 'center',
          justifyContent: 'center',
        },
        // The paper plane, nudged right so it looks centred.
        sendIcon: { marginLeft: 2 },
        attach: { width: touchTarget, height: touchTarget, alignItems: 'center', justifyContent: 'center' },
        recordMic: { transform: [{ scale: 1.25 }] },
        recording: {
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 999,
          paddingVertical: 12,
          paddingHorizontal: 14,
          backgroundColor: colors.surface,
        },
        dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
        recordTime: { fontSize: 15, color: colors.text, fontVariant: ['tabular-nums'] },
        slide: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 },
        slideText: { fontSize: 13, color: colors.muted },
        cancelText: { fontSize: 13, color: colors.danger },
      }),
    [colors]
  );

  // The held mic: where the finger went down, and whether it has slid far
  // enough left to cancel.
  const startX = useRef(0);
  const [cancelling, setCancelling] = useState(false);
  const cancellingRef = useRef(false);
  const canRecord = Boolean(onRecordStart && onRecordEnd) && !disabled;

  function handleSend() {
    if (disabled || !value.trim()) return;
    onSubmit(value.trim());
    if (clearOnSubmit) setValue('');
  }

  return (
    <View style={[submitLabel ? styles.form : styles.wrap, disabled && styles.disabled]}>
      {submitLabel && inputLabel && <Text style={styles.formLabel} accessible={false}>{inputLabel}</Text>}
      {onAttach && recordingMs === null && (
        <Pressable track="attach_a_photo_or_file" style={styles.attach} onPress={onAttach} disabled={disabled} accessibilityRole="button" accessibilityLabel="Attach a photo or file">
          <Paperclip size={21} color={colors.muted} strokeWidth={1.9} />
        </Pressable>
      )}
      {recordingMs !== null ? (
        <View style={styles.recording}>
          <View style={styles.dot} />
          <Text style={styles.recordTime}>{formatDuration(recordingMs)}</Text>
          <View style={styles.slide}>
            {cancelling ? (
              <Text style={styles.cancelText}>Release to cancel</Text>
            ) : (
              <>
                <ChevronLeft size={14} color={colors.muted} />
                <Text style={styles.slideText}>Slide to cancel</Text>
              </>
            )}
          </View>
        </View>
      ) : (
        <TextInput
          value={value}
          onChangeText={setValue}
          placeholder={placeholder}
          accessibilityLabel={inputLabel}
          placeholderTextColor={colors.muted}
          keyboardType={keyboardType}
          autoCapitalize={keyboardType === 'email-address' ? 'none' : 'sentences'}
          autoCorrect={keyboardType !== 'email-address'}
          style={[styles.input, submitLabel ? styles.formInput : styles.embeddedInput]}
          onSubmitEditing={handleSend}
          returnKeyType={submitLabel ? 'go' : 'send'}
          editable={!disabled}
          maxLength={maxLength}
        />
      )}
      {submitLabel ? (
        <Button track="composer_send" label={submitLabel} onPress={handleSend} disabled={disabled || !value.trim()} />
      ) : canRecord && (!value.trim() || recordingMs !== null) ? (
        // A plain responder view, not a Pressable: it has to follow the
        // finger sliding left while held.
        <View
          style={[styles.send, recordingMs !== null && styles.recordMic]}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => {
            startX.current = e.nativeEvent.pageX;
            cancellingRef.current = false;
            setCancelling(false);
            onRecordStart?.();
          }}
          onResponderMove={(e) => {
            const next = startX.current - e.nativeEvent.pageX > CANCEL_SLIDE;
            if (next !== cancellingRef.current) {
              cancellingRef.current = next;
              setCancelling(next);
            }
          }}
          onResponderRelease={() => onRecordEnd?.(cancellingRef.current)}
          onResponderTerminate={() => onRecordEnd?.(true)}
          accessibilityRole="button"
          accessibilityLabel="Hold to record a voice message"
        >
          <Mic size={20} color={colors.onInk} strokeWidth={2.1} />
        </View>
      ) : (
        <Pressable track="send_message" style={styles.send} onPress={handleSend} disabled={disabled || !value.trim()} accessibilityRole="button" accessibilityLabel="Send message">
          <SendHorizontal size={19} color={colors.onInk} strokeWidth={2.2} style={styles.sendIcon} />
        </Pressable>
      )}
    </View>
  );
}
