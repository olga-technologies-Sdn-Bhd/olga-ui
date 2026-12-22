import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { OlgaSpinner } from './OlgaSpinner';
import { matchingProgressMessage } from '../utils/relevance';

export function MatchingProgress({ previousCount = 0 }: { previousCount?: number }) {
  const { colors } = useTheme();
  const [started] = useState(Date.now);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(Date.now() - started), 1000);
    return () => clearInterval(timer);
  }, [started]);
  return <View style={styles.wrap}>
    <View style={styles.row} accessible accessibilityRole="progressbar" accessibilityLabel={matchingProgressMessage(elapsed)} accessibilityLiveRegion="polite">
      <OlgaSpinner color={colors.muted} />
      <Text style={[styles.text, { color: colors.text }]}>{matchingProgressMessage(elapsed)}</Text>
    </View>
    <Text style={[styles.text, { color: colors.muted }]}>{previousCount > 0 ? 'Your previous results remain below while we update them. ' : ''}You can keep browsing or use the stop control to end discovery.</Text>
  </View>;
}
const styles = StyleSheet.create({ wrap: { gap: 6, paddingVertical: 8 }, row: { flexDirection: 'row', alignItems: 'center', gap: 10 }, text: { fontSize: 14, lineHeight: 22, flexShrink: 1 } });
