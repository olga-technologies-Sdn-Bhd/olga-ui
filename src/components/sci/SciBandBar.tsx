import { Check, ChevronRight } from 'lucide-react-native';
import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { SciColors, sciColors } from '../../sci/palette';
import { formatCount } from '../../sci/score';
import { BandKey, BandPart, countText } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold } from '../../theme/typography';
import { haptics } from '../../utils/haptics';
import { PressScale } from './PressScale';
import { useReduceMotion } from './useReduceMotion';

type Props = {
  parts: BandPart[];
  selected: BandKey | null;
  onSelect: (band: BandKey | null) => void;
  hideTrack?: boolean; // rows only, no bar
  asLinks?: boolean; // each row opens its band (a chevron) instead of selecting it
};

type Band = { key: BandKey; title: string; range: string; tone: 'network' | 'waitlist' | 'repository'; parts: BandPart['key'][] };

// Network holds the people who count now plus those who would once they
// connect; the bar shows both, so the lighter part reads as room to grow.
const BANDS: Band[] = [
  { key: 'NETWORK', title: 'Network', range: '30%+ match', tone: 'network', parts: ['SCI', 'POTENTIAL'] },
  { key: 'WAITLIST', title: 'Waitlist', range: '10–29% match', tone: 'waitlist', parts: ['WAITLIST'] },
  { key: 'REPOSITORY', title: 'Repository', range: 'Below 10% or unscored', tone: 'repository', parts: ['REPOSITORY'] },
];

const fills = (p: SciColors): Record<BandPart['key'], string> => ({
  SCI: p.network,
  POTENTIAL: p.networkSoft,
  WAITLIST: p.waitlist,
  REPOSITORY: p.repository,
});

// The whole network as one slim bar, then one row per band. A row is a
// filter for the people list; tapping it again clears it.
export function SciBandBar({ parts, selected, onSelect, hideTrack, asLinks }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const palette = useMemo(() => sciColors(colors), [colors]);
  const FILL = fills(palette);
  const reduceMotion = useReduceMotion();
  const grow = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      grow.setValue(1);
      return;
    }
    const run = Animated.timing(grow, { toValue: 1, duration: 900, delay: 200, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [grow, reduceMotion]);

  const count = (key: BandPart['key']) => parts.find((p) => p.key === key)?.count ?? null;
  const bandCount = (b: Band) => {
    const values = b.parts.map(count);
    return values.every((v) => v === null) ? null : values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  };
  const total = parts.reduce((sum, p) => sum + (p.count ?? 0), 0);
  const sci = count('SCI');
  const potential = count('POTENTIAL');

  return (
    <View>
      {!hideTrack && <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {total > 0 && (
          <Animated.View style={[styles.segments, { transform: [{ scaleX: grow }] }]}>
            {parts.map((p) =>
              p.count ? (
                <View
                  key={p.key}
                  style={[
                    styles.segment,
                    { flexGrow: Math.max(p.count, total * 0.025), backgroundColor: FILL[p.key] },
                    selected && !BANDS.find((b) => b.key === selected)?.parts.includes(p.key) && styles.dimmed,
                  ]}
                />
              ) : null
            )}
          </Animated.View>
        )}
      </View>}

      <View style={[styles.rows, hideTrack && styles.rowsTight]}>
        {BANDS.map((b, i) => {
          const n = bandCount(b);
          const on = selected === b.key;
          const share = n !== null && total > 0 ? Math.round((n / total) * 100) : null;
          const extra = b.key === 'NETWORK' && sci !== null && potential ? `${formatCount(sci)} counting · ${formatCount(potential)} to connect` : b.range;
          return (
            <View key={b.key}>
              {i > 0 && <View style={styles.rule} />}
              <PressScale track="sci_band"
                onPress={() => {
                  haptics.tick();
                  onSelect(asLinks ? b.key : on ? null : b.key);
                }}
                scaleTo={0.98}
                style={[styles.row, on && styles.rowOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${b.title}, ${b.range}: ${n === null ? 'not available' : `${formatCount(n)} ${n === 1 ? 'person' : 'people'}`}`}
                accessibilityHint={asLinks ? 'Shows the people in this band' : on ? 'Clears the selection' : 'Selects this band'}
              >
                <View style={[styles.swatch, { backgroundColor: palette[b.tone] }]} />
                <View style={styles.rowText}>
                  <Text style={styles.title}>{b.title}</Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {extra}
                  </Text>
                </View>
                <View style={styles.right}>
                  <Text style={styles.count}>{countText(n, formatCount)}</Text>
                  {share !== null && <Text style={styles.share}>{share}%</Text>}
                </View>
                {asLinks ? (
                  <ChevronRight size={18} color={colors.muted} />
                ) : (
                  <View style={[styles.check, on && styles.checkOn]}>{on && <Check size={12} color={colors.onBrand} strokeWidth={3} />}</View>
                )}
              </PressScale>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    track: { height: 10, borderRadius: 5, backgroundColor: colors.surface2, overflow: 'hidden' },
    segments: { flex: 1, flexDirection: 'row', gap: 3, transformOrigin: 'left' },
    segment: { height: '100%', borderRadius: 5 },
    dimmed: { opacity: 0.22 },
    rows: { marginTop: 10 },
    rowsTight: { marginTop: 4 },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 22 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: 4, borderRadius: 14, minHeight: 48 },
    rowOn: { backgroundColor: colors.surface2 },
    swatch: { width: 10, height: 10, borderRadius: 3 },
    rowText: { flex: 1, gap: 1 },
    title: { fontSize: 14, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 11, color: colors.muted },
    right: { alignItems: 'flex-end' },
    count: { fontSize: 15, fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] },
    share: { fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] },
    check: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
    checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  });
