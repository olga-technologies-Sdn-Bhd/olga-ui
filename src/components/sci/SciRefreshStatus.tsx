import { useState } from 'react';
import { coreApi } from '../../api/core';
import type { SciSummary } from '../../api/types';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { Pressable } from '../Pressable';

type Props = { summary?: SciSummary | null; onSetup?: () => void; updating: boolean; slow: boolean; onRetry: () => void; color?: string };

// Keep the last confirmed SCI visible. Status is inline and never blocks use.
export function SciRefreshStatus({ summary, onSetup, updating, slow, onRetry, color }: Props) {
  const { colors } = useTheme();
  const textColor = color ?? colors.muted;
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  if (summary?.intent_status === 'PROCESSING') return <Text style={{ color: textColor }}>Preparing your intent…</Text>;
  const setup = summary?.intent_status === 'MISSING' || summary?.intent_status === 'FAILED';
  // Home has a separate dismissible setup prompt. Failed goals always need a recovery path.
  if (setup && !onSetup) return null;
  if (setup || summary?.projection_status === 'FAILED') {
    const action = setup ? (summary?.intent_status === 'FAILED' ? 'Review your intent' : 'Create your intent')
      : retrying ? 'Retrying…' : retryFailed ? 'Retry failed. Try again' : 'Retry SCI calculation';
    return (
      <Pressable track="sci_refresh_retry" accessibilityRole="button" hitSlop={6} onPress={event => {
        event.stopPropagation();
        if (setup) return onSetup?.();
        if (retrying) return;
        setRetrying(true);
        setRetryFailed(false);
        coreApi.retrySci().then(() => onRetry()).catch(() => { setRetryFailed(true); onRetry(); })
          .finally(() => setRetrying(false));
      }}>
        <Text style={[styles.retry, { color: textColor }]}>{action}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.wrap}>
      <Text accessibilityLiveRegion="polite" style={[styles.text, { color: textColor }]}>
        {updating ? (slow ? 'Scores are delayed. Your last score is shown.' : 'Refreshing your SCI™…') : 'SCI™ up to date'}
      </Text>
      {updating && slow && (
        <Pressable
          track="sci_refresh_retry"
          accessibilityRole="button"
          accessibilityLabel="Check SCI again"
          hitSlop={8}
          onPress={(event) => { event.stopPropagation(); onRetry(); }}
        >
          <Text style={[styles.retry, { color: textColor }]}>Check again</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 6, gap: 6 },
  text: { fontSize: 13, lineHeight: 18 },
  retry: { fontSize: 13, lineHeight: 18, textDecorationLine: 'underline' },
});
