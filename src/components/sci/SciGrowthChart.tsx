import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, LayoutChangeEvent, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { coreApi } from '../../api/core';
import type { SciHistoryPoint, SciHistoryRange } from '../../api/types';
import { sciColors } from '../../sci/palette';
import { countOrNull, formatCount } from '../../sci/score';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { monotonePath } from './chartPath';
import { haptics } from '../../utils/haptics';
import { useReduceMotion } from './useReduceMotion';

const RANGES: { key: SciHistoryRange; label: string }[] = [
  { key: '30d', label: '1M' },
  { key: '90d', label: '3M' },
  { key: '1y', label: '1Y' },
];
const HEIGHT = 128;
const TAB_W = 42; // each range tab
const TAB_GAP = 2;
const PAD_TOP = 10;
const PAD_BOTTOM = 20;

type Point = { date: Date; sci: number; potential: number };

function readPoints(raw: SciHistoryPoint[] | undefined): Point[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => ({ date: new Date(`${p?.date}T00:00:00Z`), sci: countOrNull(p?.sci_count), potential: countOrNull(p?.potential_count) }))
    .filter((p): p is { date: Date; sci: number; potential: number } => !Number.isNaN(p.date.getTime()) && p.sci !== null)
    .map((p) => ({ ...p, potential: p.potential ?? 0 }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

const dayLabel = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// refreshKey: change it to read the history again (focus, pull-to-refresh).
type Props = { refreshKey?: unknown };

// The index over time, as a market chart: the SCI as a solid line with a
// soft fill, scaled to its own range; how many more could count is read out
// below. 1M / 3M / 1Y switch the range; drag to read a day.
// Points are the server's daily snapshots; nothing is filled in between.
export function SciGrowthChart({ refreshKey }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const palette = useMemo(() => sciColors(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const [range, setRange] = useState<SciHistoryRange>('30d');
  const [points, setPoints] = useState<Point[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [w, setW] = useState(0);
  const [scrub, setScrubRaw] = useState<number | null>(null);
  // A light tick each time the finger reaches a new point.
  const lastTick = useRef<number | null>(null);
  const setScrub = useCallback((i: number | null) => {
    if (i !== null && i !== lastTick.current) haptics.tick();
    lastTick.current = i;
    setScrubRaw(i);
  }, []);

  const thumb = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const to = RANGES.findIndex((r) => r.key === range) * (TAB_W + TAB_GAP);
    if (reduceMotion) thumb.setValue(to);
    else Animated.spring(thumb, { toValue: to, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
  }, [range, thumb, reduceMotion]);

  const load = useCallback(async (r: SciHistoryRange) => {
    try {
      const h = await coreApi.getSciHistory(r);
      setPoints(readPoints(h?.points));
      setFailed(false);
    } catch {
      setFailed(true);
      setPoints((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    load(range);
  }, [load, range, refreshKey]);

  const pts = points ?? [];
  const enough = pts.length >= 2;
  // Like a market chart, the axis fits the line's own range (with a little
  // room), so a change from 6 to 7 reads as a rise, not a flat line.
  const lo = pts.length ? Math.min(...pts.map((p) => p.sci)) : 0;
  const hi = pts.length ? Math.max(...pts.map((p) => p.sci)) : 1;
  const pad = Math.max(0.6, (hi - lo) * 0.12);
  const yMin = Math.max(0, lo - pad);
  const yMax = hi + pad;
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const base = PAD_TOP + plotH;
  const t0 = pts[0]?.date.getTime() ?? 0;
  const t1 = pts[pts.length - 1]?.date.getTime() ?? 1;
  const xAt = (d: Date) => (t1 === t0 ? w / 2 : ((d.getTime() - t0) / (t1 - t0)) * w);
  const yAt = (n: number) => PAD_TOP + plotH - ((n - yMin) / (yMax - yMin || 1)) * plotH;
  const sciLine = enough && w ? monotonePath(pts.map((p) => ({ x: xAt(p.date), y: yAt(p.sci) }))) : '';
  const sciArea = sciLine ? `${sciLine} L${w},${base} L0,${base} Z` : '';

  // Draws in from the left each time a range loads.
  const reveal = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!w || !enough) return;
    if (reduceMotion) {
      reveal.setValue(1);
      return;
    }
    reveal.setValue(0);
    const run = Animated.timing(reveal, { toValue: 1, duration: 900, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [w, enough, points, reveal, reduceMotion]);

  const nearest = (x: number) => {
    if (!enough || !w) return null;
    let best = 0;
    pts.forEach((p, i) => {
      if (Math.abs(xAt(p.date) - x) < Math.abs(xAt(pts[best].date) - x)) best = i;
    });
    return best;
  };
  const latest = useRef(nearest);
  latest.current = nearest;
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderTerminationRequest: () => true,
        onPanResponderGrant: (e) => setScrub(latest.current(e.nativeEvent.locationX)),
        onPanResponderMove: (e) => setScrub(latest.current(e.nativeEvent.locationX)),
        onPanResponderRelease: () => setScrub(null),
        onPanResponderTerminate: () => setScrub(null),
      }),
    [setScrub]
  );

  const first = pts[0];
  // The range's highest day (the latest one if several tie), marked quietly.
  const peak = pts.reduce<Point | undefined>((best, p) => (!best || p.sci >= best.sci ? p : best), undefined);
  const last = pts[pts.length - 1];
  const focus = scrub !== null ? pts[scrub] : last;
  const change = enough && first && last ? last.sci - first.sci : null;
  const rangeLabel = RANGES.find((r) => r.key === range)?.label ?? '';

  const a11y = !enough
    ? 'Your growth line starts once Ol-ga has two days of your index.'
    : `Your index went from ${formatCount(first.sci)} on ${dayLabel(first.date)} to ${formatCount(last.sci)} on ${dayLabel(last.date)}. ${formatCount(last.potential)} more could count.`;

  return (
    <View>
      <View style={styles.head}>
        <View style={styles.headText}>
          <Text style={styles.title}>Your growth</Text>
          {enough && focus ? (
            <Text style={styles.sub} numberOfLines={1}>
              <Text style={styles.value}>{formatCount(focus.sci)}</Text>
              {scrub !== null ? `  ${dayLabel(focus.date)}` : ''}
              {scrub !== null && first && focus.sci !== first.sci ? (
                <Text style={focus.sci > first.sci ? styles.up : styles.flat}>{`  ${focus.sci > first.sci ? '+' : ''}${formatCount(focus.sci - first.sci)}`}</Text>
              ) : null}
              {scrub === null && change !== null ? (
                <Text style={change > 0 ? styles.up : styles.flat}>{`  ${change > 0 ? '+' : ''}${formatCount(change)} in ${rangeLabel}`}</Text>
              ) : null}
            </Text>
          ) : (
            <Text style={styles.sub}>How your index changes over time</Text>
          )}
        </View>
        <View style={styles.ranges} accessibilityRole="tablist">
          {/* The selected tab's background slides between tabs. */}
          <Animated.View style={[styles.rangeThumb, { transform: [{ translateX: thumb }] }]} pointerEvents="none" />
          {RANGES.map((r) => {
            const on = r.key === range;
            return (
              <Pressable
                key={r.key}
                onPress={() => {
                  if (!on) haptics.tap();
                  setRange(r.key);
                }}
                hitSlop={6}
                style={styles.range}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={r.key === '30d' ? 'Last month' : r.key === '90d' ? 'Last 3 months' : 'Last year'}
              >
                <Text style={[styles.rangeText, on && styles.rangeTextOn]}>{r.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.plot} onLayout={(e: LayoutChangeEvent) => setW(Math.round(e.nativeEvent.layout.width))} accessible accessibilityRole="image" accessibilityLabel={a11y}>
        {points === null ? (
          <View style={[styles.placeholder, { height: HEIGHT }]} />
        ) : !enough ? (
          <View style={[styles.empty, { height: HEIGHT }]}>
            <Svg width={w} height={HEIGHT} style={StyleSheet.absoluteFill}>
              <Line x1={0} y1={base} x2={w} y2={base} stroke={colors.line} strokeWidth={1} />
              {last && <Circle cx={w - 6} cy={yAt(last.sci)} r={5} fill={palette.network} />}
            </Svg>
            <Text style={styles.emptyText}>
              {failed ? 'Your growth line could not load. Pull down to try again.' : 'Your growth line starts today. Ol-ga saves your index once a day, so check back tomorrow.'}
            </Text>
          </View>
        ) : (
          w > 0 && (
            <View style={{ height: HEIGHT }} {...responder.panHandlers}>
              <Animated.View style={[{ width: reveal.interpolate({ inputRange: [0, 1], outputRange: [0, w] }), height: HEIGHT }, styles.clip]}>
                <Svg width={w} height={HEIGHT}>
                  <Defs>
                    <LinearGradient id="growFill" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor={palette.network} stopOpacity={0.28} />
                      <Stop offset="1" stopColor={palette.network} stopOpacity={0.02} />
                    </LinearGradient>
                  </Defs>
                  {[0.5].map((f) => (
                    <Line key={f} x1={0} y1={PAD_TOP + plotH * f} x2={w} y2={PAD_TOP + plotH * f} stroke={colors.line} strokeWidth={1} strokeDasharray="2 5" />
                  ))}
                  <Line x1={0} y1={base} x2={w} y2={base} stroke={colors.line} strokeWidth={1} />
                  <Path d={sciArea} fill="url(#growFill)" />
                  <Path d={sciLine} fill="none" stroke={palette.network} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                  {scrub === null && peak && peak !== last && (
                    <Circle cx={xAt(peak.date)} cy={yAt(peak.sci)} r={3} fill={colors.surface} stroke={palette.network} strokeWidth={1.5} />
                  )}
                  {scrub === null && last && <Circle cx={xAt(last.date)} cy={yAt(last.sci)} r={4.5} fill={palette.network} stroke={colors.surface} strokeWidth={2} />}
                  {scrub !== null && focus && (
                    <>
                      <Line x1={xAt(focus.date)} y1={PAD_TOP} x2={xAt(focus.date)} y2={base} stroke={colors.text} strokeOpacity={0.35} strokeWidth={1} />
                      <Circle cx={xAt(focus.date)} cy={yAt(focus.sci)} r={5} fill={palette.network} stroke={colors.surface} strokeWidth={2} />
                    </>
                  )}
                </Svg>
              </Animated.View>
              <View style={[styles.axis, { top: base + 4 }]} pointerEvents="none">
                <Text style={styles.tick}>{dayLabel(first.date)}</Text>
                <Text style={styles.tick}>{dayLabel(last.date)}</Text>
              </View>
            </View>
          )
        )}
      </View>

      {enough && (
        <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.key}>
            <View style={[styles.keyLine, { backgroundColor: palette.network }]} />
            <Text style={styles.keyText}>In your index</Text>
          </View>
          {focus && (
            <Text style={styles.keyText}>
              {formatCount(focus.potential)} more could count
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    clip: { overflow: 'hidden' },
    head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
    headText: { flex: 1, gap: 3 },
    title: { fontSize: 17, fontWeight: semibold, color: colors.text, letterSpacing: -0.2 },
    sub: { fontSize: 13, color: colors.muted },
    value: { fontFamily: fonts.headingBold, fontSize: 15, fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] },
    up: { color: colors.positive, fontWeight: semibold },
    flat: { color: colors.muted },
    ranges: { flexDirection: 'row', backgroundColor: colors.surface2, borderRadius: 10, padding: 3, gap: TAB_GAP },
    range: { width: TAB_W, paddingVertical: 5, borderRadius: 8, alignItems: 'center' },
    rangeThumb: { position: 'absolute', top: 3, left: 3, width: TAB_W, bottom: 3, borderRadius: 8, backgroundColor: colors.surface },
    rangeText: { fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] },
    rangeTextOn: { color: colors.text, fontWeight: semibold },
    plot: { marginTop: 14 },
    placeholder: { borderRadius: 12, backgroundColor: colors.surface2, opacity: 0.5 },
    empty: { justifyContent: 'center', paddingHorizontal: 12 },
    emptyText: { fontSize: 13, lineHeight: 19, color: colors.muted, textAlign: 'center' },
    axis: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between' },
    tick: { fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] },
    legend: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 10 },
    key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    keyLine: { width: 14, height: 3, borderRadius: 2 },
    keyText: { fontSize: 12, color: colors.muted },
  });
