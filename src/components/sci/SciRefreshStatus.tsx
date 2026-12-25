import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { Pressable } from '../Pressable';

type Props = { updating: boolean; slow: boolean; onRetry: () => void; color?: string };

// Keep the last confirmed SCI visible. Status is inline and never blocks use.
export function SciRefreshStatus({ updating, slow, onRetry, color }: Props) {
  const { colors } = useTheme();
  const textColor = color ?? colors.muted;
  return (
    <View style={styles.wrap}>
      <Text accessibilityLiveRegion="polite" style={[styles.text, { color: textColor }]}>
        {updating ? (slow ? 'Still refreshing. You can keep exploring.' : 'Refreshing your SCI™…') : 'SCI™ up to date'}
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
