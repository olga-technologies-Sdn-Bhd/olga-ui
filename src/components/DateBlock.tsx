import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { fonts, semibold } from '../theme/typography';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// Boards 02 and 05: a sand date block (day over month) in place of the old
// numbered circles. Device local time.
// outlined: a bordered block on the page surface (the Events list).
// ink: a dark block with white text (the Events list, as in the video).
export function DateBlock({ iso, size = 'md', outlined, ink }: { iso: string; size?: 'sm' | 'md'; outlined?: boolean; ink?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const date = new Date(iso);
  const valid = !Number.isNaN(date.getTime());
  const small = size === 'sm';
  return (
    <View style={[styles.block, small && styles.blockSm, outlined && styles.outlined, ink && styles.ink]} accessibilityLabel={valid ? date.toDateString() : undefined}>
      <Text style={[styles.day, small && styles.daySm, ink && styles.inkText]}>{valid ? date.getDate() : '–'}</Text>
      <Text style={[styles.month, ink && styles.inkMonth]}>{valid ? MONTHS[date.getMonth()] : ''}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    block: {
      width: 54,
      height: 58,
      borderRadius: 14,
      backgroundColor: colors.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    blockSm: { width: 46, height: 50, borderRadius: 12 },
    ink: { backgroundColor: colors.ink },
    inkText: { color: colors.onInk },
    inkMonth: { color: colors.onInk, opacity: 0.75 },
    outlined: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
    day: { fontFamily: fonts.headingExtraBold, fontSize: 18, fontWeight: semibold, color: colors.text, lineHeight: 21 },
    daySm: { fontSize: 16, lineHeight: 19 },
    month: { fontFamily: fonts.monoBold, fontSize: 10, letterSpacing: 1, fontWeight: semibold, color: colors.muted },
  });
