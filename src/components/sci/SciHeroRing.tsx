import { ChevronRight, TrendingUp } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCount } from '../../sci/score';
import type { GoalView } from '../../sci/visual';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { CapitalOrb } from '../CapitalOrb';
import { useReduceMotion } from './useReduceMotion';

type Props = {
  count: number | null; // sci_count; null shows "–"
  monthChange: number | null;
  potential: number | null;
  goal: GoalView | null;
  recalculating: boolean;
  stillUpdating?: boolean; // the poll gave up: offer "Check again"
  onCheckAgain?: () => void;
  businessName?: string | null;
  onBusiness: () => void;
  asOf?: string | null; // summary.as_of
};

// The top of the SCI page is Home's Social Capital card, grown up: the same
// white card, the orb beside the count, the same green "this month" chip.
// Below it, the goal as the prototype's plain progress bar with a notch per
// milestone. The count and the bar settle once on open; nothing else moves.
// "just now", "5 min ago", "3 h ago", "2 Dec".
function ago(iso: string | null | undefined, now = Date.now()): string {
  const t = new Date(iso ?? '').getTime();
  if (Number.isNaN(t)) return '';
  const min = Math.round((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function SciHeroRing({ count, monthChange, potential, goal, recalculating, stillUpdating, onCheckAgain, businessName, onBusiness, asOf }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();

  const clock = useRef(new Animated.Value(0)).current;
  const [t, setT] = useState(0);
  useEffect(() => {
    const id = clock.addListener(({ value }) => setT(value));
    return () => clock.removeListener(id);
  }, [clock]);
  useEffect(() => {
    if (reduceMotion) {
      clock.setValue(1);
      return;
    }
    clock.setValue(0);
    const run = Animated.timing(clock, { toValue: 1, duration: 900, delay: 100, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [clock, count, goal?.percent, reduceMotion]);

  const shownCount = count === null ? null : Math.round(count * t);
  const fill = goal ? goal.percent * t : 0;

  const a11y = [
    `Social Capital Index: ${count === null ? 'not available' : `${formatCount(count)} ${count === 1 ? 'person' : 'people'}`}.`,
    goal ? `${Math.round(goal.percent)} percent of your goal of ${formatCount(goal.value)}.` : '',
    monthChange ? `${monthChange > 0 ? 'Up' : 'Down'} ${formatCount(Math.abs(monthChange))} this month.` : '',
    potential ? `${formatCount(potential)} more one step away.` : '',
    recalculating ? 'Updating your scores.' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <View style={styles.card}>
      <View style={styles.top}>
        <Text style={styles.title} numberOfLines={1}>
          Social Capital Index
        </Text>
        <Pressable
          onPress={onBusiness}
          hitSlop={8}
          style={({ pressed }) => [styles.business, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={businessName ? `Your business, ${businessName}. Edit what you offer and want` : 'Add your business'}
        >
          <Text style={styles.businessText} numberOfLines={1}>
            {businessName || 'Add business'}
          </Text>
          <ChevronRight size={14} color={colors.muted} />
        </Pressable>
      </View>

      <View style={styles.row} accessible accessibilityRole="summary" accessibilityLabel={a11y}>
        <CapitalOrb size={76} />
        <View style={styles.countCol}>
          <Text style={styles.count} numberOfLines={1} adjustsFontSizeToFit>
            {shownCount === null ? '–' : formatCount(shownCount)}
          </Text>
          <Text style={styles.countLabel}>People in your index</Text>
          {recalculating ? (
            <Text style={styles.note}>{stillUpdating ? 'Still updating your scores.' : 'Updating your scores…'}</Text>
          ) : !!monthChange && monthChange > 0 ? (
            <View style={styles.delta}>
              <TrendingUp size={14} color={colors.positive} strokeWidth={2.4} />
              <Text style={styles.deltaText}>+{formatCount(monthChange)} this month</Text>
            </View>
          ) : null}
          {recalculating && stillUpdating && onCheckAgain && (
            <Pressable onPress={onCheckAgain} hitSlop={10} accessibilityRole="button">
              <Text style={styles.link}>Check again</Text>
            </Pressable>
          )}
        </View>
      </View>

      {goal && (
        <View style={styles.goal} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View style={styles.goalHead}>
            <Text style={styles.goalText}>
              {goal.remaining > 0 ? (
                <>
                  <Text style={styles.strong}>{formatCount(goal.remaining)} more</Text> to reach {formatCount(goal.value)}
                </>
              ) : (
                <>
                  Goal of <Text style={styles.strong}>{formatCount(goal.value)}</Text> reached
                </>
              )}
            </Text>
            <Text style={styles.goalPct}>{Math.round(goal.percent)}%</Text>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${fill}%` }]} />
            {goal.ticks.map((tick) => (
              <View key={tick.percent} style={[styles.notch, { left: `${tick.percent}%` }, fill >= tick.percent && styles.notchOn]} />
            ))}
          </View>
        </View>
      )}

      {(!!potential || (!!ago(asOf) && !recalculating)) && (
        <View style={styles.foot}>
          {!!potential && (
            <Text style={styles.footText}>
              <Text style={styles.footStrong}>+{formatCount(potential)}</Text> more would count once they join or connect
            </Text>
          )}
          {!!ago(asOf) && !recalculating && <Text style={styles.updated}>Updated {ago(asOf)}</Text>}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.xl,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      paddingVertical: 14,
      paddingHorizontal: 16,
      overflow: 'hidden',
    },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    business: { flexDirection: 'row', alignItems: 'center', gap: 2, maxWidth: '45%', paddingVertical: 5, paddingLeft: 10, paddingRight: 6, borderRadius: 999, backgroundColor: colors.surface2 },
    businessText: { fontSize: 12, color: colors.text, flexShrink: 1 },
    pressed: { opacity: 0.6 },
    // As on Home: the orb's halo bleeds into the card edge.
    row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: -16, marginTop: 4 },
    countCol: { flex: 1, gap: 2 },
    count: { fontFamily: fonts.headingBold, fontSize: 44, lineHeight: 48, fontWeight: semibold, letterSpacing: -1.5, color: colors.text, fontVariant: ['tabular-nums'] },
    countLabel: { fontSize: 13, color: colors.muted },
    note: { fontSize: 11.5, color: colors.muted, marginTop: 4 },
    link: { fontSize: 13, fontWeight: semibold, color: colors.accent, marginTop: 4 },
    delta: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 6, backgroundColor: colors.positiveSoft, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 8 },
    deltaText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.positive },
    goal: { marginTop: 12, gap: 8 },
    goalHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
    goalText: { fontSize: 13, color: colors.muted },
    strong: { color: colors.text, fontWeight: semibold },
    goalPct: { fontSize: 13, fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] },
    // The prototype's progress bar, with a notch for each milestone.
    track: { height: 7, backgroundColor: colors.progressTrack, borderRadius: 99, overflow: 'hidden' },
    fill: { height: '100%', borderRadius: 99, backgroundColor: colors.brand },
    notch: { position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1, backgroundColor: colors.surface, opacity: 0.9 },
    notchOn: { opacity: 0.6 },
    foot: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    footText: { fontSize: 13, color: colors.muted },
    updated: { fontSize: 11, color: colors.muted, marginTop: 6 },
    footStrong: { color: colors.positive, fontWeight: semibold },
  });
