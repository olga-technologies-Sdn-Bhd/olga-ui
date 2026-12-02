import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { useReduceMotion } from './useReduceMotion';

// The SCI page's shape while its first numbers load: the index card and a
// chart card in quiet blocks, so nothing jumps when the data arrives. The
// blocks breathe very slowly (no shimmer); still with reduce motion on.
export function SciPageSkeleton() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const to = (v: number) => Animated.timing(pulse, { toValue: v, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([to(1), to(0)]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] });

  return (
    <Animated.View style={{ opacity, gap: 12 }} accessible accessibilityLabel="Loading your Social Capital Index">
      <View style={styles.card}>
        <View style={[styles.line, { width: '55%', height: 14 }]} />
        <View style={styles.row}>
          <View style={styles.orb} />
          <View style={styles.col}>
            <View style={[styles.line, { width: 56, height: 40 }]} />
            <View style={[styles.line, { width: '70%' }]} />
            <View style={[styles.pill]} />
          </View>
        </View>
        <View style={[styles.line, { width: '100%', height: 7, marginTop: 14 }]} />
      </View>
      <View style={styles.card}>
        <View style={[styles.line, { width: '40%', height: 14 }]} />
        <View style={[styles.line, { width: '25%', marginTop: 10 }]} />
        <View style={styles.chart} />
      </View>
    </Animated.View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 16 },
    col: { flex: 1, gap: 8 },
    orb: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.surface2 },
    line: { height: 10, borderRadius: 5, backgroundColor: colors.surface2 },
    pill: { width: 120, height: 24, borderRadius: 12, backgroundColor: colors.surface2 },
    chart: { height: 120, borderRadius: 12, backgroundColor: colors.surface2, marginTop: 16, opacity: 0.6 },
  });
