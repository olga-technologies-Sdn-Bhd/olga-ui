import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { OlgaSpinner } from './OlgaSpinner';

// Keep native gesture handling while the app draws the refresh indicator.
export const hiddenRefreshIndicatorProps = {
  colors: ['transparent'],
  progressBackgroundColor: 'transparent',
  tintColor: 'transparent',
};

export function OlgaRefreshIndicator({ refreshing, top = 0 }: { refreshing: boolean; top?: number }) {
  const { colors } = useTheme();
  if (!refreshing) return null;

  return (
    <View pointerEvents="none" style={[styles.overlay, { top: top + 8 }]}>
      <OlgaSpinner color={colors.text} style={[styles.badge, { backgroundColor: colors.surface, borderColor: colors.outline }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  badge: { width: 36, height: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
});
