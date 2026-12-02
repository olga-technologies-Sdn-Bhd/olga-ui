import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, LayoutChangeEvent, PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, LinearGradient, Path, Rect, Stop, Circle } from 'react-native-svg';
import type { SciContact } from '../../api/types';
import { sciColors } from '../../sci/palette';
import { displayScore, isHistory } from '../../sci/score';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { useReduceMotion } from './useReduceMotion';

type Props = { contacts: SciContact[] };

const BINS = 10; // 0-9, 10-19, ... 90-100
const HEIGHT = 150;
const PAD_TOP = 34; // room for the read-out above the curve
const PAD_BOTTOM = 22; // room for the axis labels

// People counted per ten points of fit, from the server's scores only.
export function fitBins(contacts: SciContact[]): number[] {
  const bins = new Array(BINS).fill(0);
  for (const c of contacts) {
    if (isHistory(c)) continue;
    const s = displayScore(c.score);
    if (s === null) continue;
    bins[Math.min(BINS - 1, Math.floor(Math.max(0, s) / 10))] += 1;
  }
  return bins;
}

// A smooth line through the points that never overshoots (monotone cubic),
// so the curve never dips below zero or invents a peak.
function monotonePath(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  if (n < 2) return '';
  const dx = (i: number) => pts[i + 1].x - pts[i].x;
  const slope = (i: number) => (pts[i + 1].y - pts[i].y) / dx(i);
  const m: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) m.push(slope(0));
    else if (i === n - 1) m.push(slope(n - 2));
    else {
      const a = slope(i - 1);
      const b = slope(i);
      m.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b));
    }
  }
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx(i) / 3;
    d += ` C${pts[i].x + h},${pts[i].y + m[i] * h} ${pts[i + 1].x - h},${pts[i + 1].y - m[i + 1] * h} ${pts[i + 1].x},${pts[i + 1].y}`;
  }
  return d;
}

// Where the member's people sit by fit, as one smooth area: the more people
// at a score, the higher the curve. The three bands are shaded in their own
// colour (Repository under 10, Waitlist 10-29, Network 30+). Drag across it
// to read any point.
export function SciFitCurve({ contacts }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const palette = useMemo(() => sciColors(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const [w, setW] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const bins = useMemo(() => fitBins(contacts), [contacts]);
  // The line's shape is lightly smoothed (1-2-1 over neighbours) so it reads
  // as a trend, not steps; every number shown is the exact count.
  const shape = useMemo(() => bins.map((n, i) => ((bins[i - 1] ?? n) + 2 * n + (bins[i + 1] ?? n)) / 4), [bins]);
  const max = Math.max(1, ...shape) * 1.1;
  const total = bins.reduce((a, b) => a + b, 0);

  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const xAt = (score: number) => (score / 100) * w;
  const yAt = (n: number) => PAD_TOP + plotH - (n / max) * plotH;
  // One point per bin centre, pinned to the baseline at both ends.
  const pts = useMemo(() => {
    if (!w) return [];
    const inner = shape.map((n, i) => ({ x: xAt(i * 10 + 5), y: yAt(n) }));
    return [{ x: 0, y: yAt(shape[0]) }, ...inner, { x: w, y: yAt(shape[BINS - 1]) }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, shape, max]);
  const line = monotonePath(pts);
  const base = PAD_TOP + plotH;
  const area = line ? `${line} L${w},${base} L0,${base} Z` : '';

  // The curve draws in from the left once, when the card first appears.
  const reveal = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!w) return;
    if (reduceMotion) {
      reveal.setValue(1);
      return;
    }
    const run = Animated.timing(reveal, { toValue: 1, duration: 1000, delay: 150, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [w, reveal, reduceMotion]);

  const pick = (x: number) => (w ? Math.max(0, Math.min(BINS - 1, Math.floor((x / w) * BINS))) : null);
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
        // A vertical drag still scrolls the page.
        onPanResponderTerminationRequest: () => true,
        onPanResponderGrant: (e) => setScrub(pick(e.nativeEvent.locationX)),
        onPanResponderMove: (e) => setScrub(pick(e.nativeEvent.locationX)),
        onPanResponderRelease: () => setScrub(null),
        onPanResponderTerminate: () => setScrub(null),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [w]
  );

  const bandOf = (i: number) => (i >= 3 ? 'Network' : i >= 1 ? 'Waitlist' : 'Repository');
  const toneOf = (i: number) => (i >= 3 ? palette.network : i >= 1 ? palette.waitlist : palette.repository);
  const peak = bins.indexOf(Math.max(...bins));
  const a11y =
    total === 0
      ? 'No scores yet.'
      : `Fit of ${total} people. ${bins
          .map((n, i) => (n ? `${n} scored ${i * 10} to ${i === BINS - 1 ? 100 : i * 10 + 9}` : ''))
          .filter(Boolean)
          .join(', ')}. Most people score ${peak * 10} to ${peak * 10 + 9}.`;

  const shown = scrub ?? null;
  const readout =
    shown === null
      ? { big: `${total}`, small: total === 1 ? 'person scored' : 'people scored' }
      : { big: `${bins[shown]}`, small: `${bins[shown] === 1 ? 'person' : 'people'} at ${shown * 10}–${shown === BINS - 1 ? 100 : shown * 10 + 9} · ${bandOf(shown)}` };

  const regions = [
    { from: 0, to: 10, color: palette.repository },
    { from: 10, to: 30, color: palette.waitlist },
    { from: 30, to: 100, color: palette.network },
  ];

  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(Math.round(e.nativeEvent.layout.width))} accessible accessibilityRole="image" accessibilityLabel={a11y}>
      <View style={styles.readout} pointerEvents="none">
        <Text style={styles.big}>{readout.big}</Text>
        <Text style={styles.small} numberOfLines={1}>
          {readout.small}
        </Text>
      </View>
      {w > 0 && (
        <View style={{ height: HEIGHT, marginTop: -PAD_TOP + 6 }} {...responder.panHandlers}>
          <Animated.View style={{ width: reveal.interpolate({ inputRange: [0, 1], outputRange: [0, w] }), height: HEIGHT, overflow: 'hidden' }}>
            <Svg width={w} height={HEIGHT}>
              <Defs>
                {regions.map((r) => (
                  <LinearGradient key={`g${r.from}`} id={`fit${r.from}`} x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={r.color} stopOpacity={0.32} />
                    <Stop offset="1" stopColor={r.color} stopOpacity={0.02} />
                  </LinearGradient>
                ))}
                {regions.map((r) => (
                  <ClipPath key={`c${r.from}`} id={`clip${r.from}`}>
                    <Rect x={xAt(r.from)} y={0} width={xAt(r.to) - xAt(r.from)} height={HEIGHT} />
                  </ClipPath>
                ))}
              </Defs>
              {/* Recessive guides: the baseline and the two band edges. */}
              <Line x1={0} y1={base} x2={w} y2={base} stroke={colors.line} strokeWidth={1} />
              {[10, 30].map((s) => (
                <Line key={s} x1={xAt(s)} y1={PAD_TOP - 4} x2={xAt(s)} y2={base} stroke={colors.line} strokeWidth={1} strokeDasharray="2 4" />
              ))}
              {regions.map((r) => (
                <G key={r.from} clipPath={`url(#clip${r.from})`}>
                  <Path d={area} fill={`url(#fit${r.from})`} />
                  <Path d={line} fill="none" stroke={r.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                </G>
              ))}
              {shown !== null && (
                <>
                  <Line x1={xAt(shown * 10 + 5)} y1={PAD_TOP - 4} x2={xAt(shown * 10 + 5)} y2={base} stroke={colors.text} strokeOpacity={0.35} strokeWidth={1} />
                  <Circle cx={xAt(shown * 10 + 5)} cy={yAt(shape[shown])} r={5} fill={toneOf(shown)} stroke={colors.surface} strokeWidth={2} />
                </>
              )}
            </Svg>
          </Animated.View>
          <View style={[styles.axis, { top: base + 6 }]} pointerEvents="none">
            {[0, 10, 30, 100].map((s) => (
              <Text key={s} style={[styles.tick, { left: xAt(s) - (s === 100 ? 24 : s === 0 ? 0 : 8) }]}>
                {s}
              </Text>
            ))}
          </View>
        </View>
      )}
      <Text style={styles.hint}>Fit score · drag to explore</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    readout: { flexDirection: 'row', alignItems: 'baseline', gap: 6, height: PAD_TOP - 6 },
    big: { fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] },
    small: { fontSize: 13, color: colors.muted, flexShrink: 1 },
    axis: { position: 'absolute', left: 0, right: 0, height: 14 },
    tick: { position: 'absolute', fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] },
    hint: { fontSize: 11, color: colors.muted, textAlign: 'right', marginTop: 2 },
  });
