import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, LayoutChangeEvent, PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, LinearGradient, Path, Rect, Stop, Circle } from 'react-native-svg';
import type { SciContact } from '../../api/types';
import { sciColors } from '../../sci/palette';
import { displayScore, isHistory } from '../../sci/score';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { monotonePath } from './chartPath';
import { haptics } from '../../utils/haptics';
import { useReduceMotion } from './useReduceMotion';

type Band = 'NETWORK' | 'WAITLIST' | 'REPOSITORY';
// focus: the band picked in the rows under the graph; the curve brings it
// forward and quiets the rest. focusCount: that band's total, for the read-out.
type Props = { contacts: SciContact[]; focus?: Band | null; focusCount?: number | null };

const AnimatedG = Animated.createAnimatedComponent(G);
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const BAND_INFO: Record<Band, { title: string; range: string }> = {
  REPOSITORY: { title: 'Repository', range: 'under 10' },
  WAITLIST: { title: 'Waitlist', range: '10–29' },
  NETWORK: { title: 'Network', range: '30+' },
};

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

// Where the member's people sit by fit, as one smooth area: the more people
// at a score, the higher the curve. The three bands are shaded in their own
// colour (Repository under 10, Waitlist 10-29, Network 30+). Drag across it
// to read any point.
export function SciFitCurve({ contacts, focus = null, focusCount = null }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const palette = useMemo(() => sciColors(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const [w, setW] = useState(0);
  const [scrub, setScrubRaw] = useState<number | null>(null);
  // A light tick each time the finger reaches a new point.
  const lastTick = useRef<number | null>(null);
  const setScrub = useCallback((i: number | null) => {
    if (i !== null && i !== lastTick.current) haptics.tick();
    lastTick.current = i;
    setScrubRaw(i);
  }, []);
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
    [w, setScrub]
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

  const regions: { key: Band; from: number; to: number; color: string }[] = [
    { key: 'REPOSITORY', from: 0, to: 10, color: palette.repository },
    { key: 'WAITLIST', from: 10, to: 30, color: palette.waitlist },
    { key: 'NETWORK', from: 30, to: 100, color: palette.network },
  ];

  // Picking a band below eases the other two back and lifts a soft
  // spotlight behind the chosen one; picking none brings all three back.
  const emphasis = useRef(regions.map(() => new Animated.Value(1))).current;
  const spot = useRef(new Animated.Value(0)).current;
  const [spotAt, setSpotAt] = useState<Band | null>(null);
  useEffect(() => {
    if (focus) setSpotAt(focus);
    const ease = Easing.bezier(0.22, 1, 0.36, 1);
    const anims = [
      ...regions.map((r, i) =>
        Animated.timing(emphasis[i], { toValue: !focus || r.key === focus ? 1 : 0.16, duration: reduceMotion ? 0 : 420, easing: ease, useNativeDriver: false })
      ),
      Animated.timing(spot, { toValue: focus ? 1 : 0, duration: reduceMotion ? 0 : 420, easing: ease, useNativeDriver: false }),
    ];
    const run = Animated.parallel(anims);
    run.start();
    return () => run.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, reduceMotion]);
  const spotRegion = regions.find((r) => r.key === spotAt);

  // The read-out settles in when the picked band changes (a quick fade and
  // a 4-point rise); dragging updates it instantly.
  const readFade = useRef(new Animated.Value(1)).current;
  const firstFocus = useRef(true);
  useEffect(() => {
    if (firstFocus.current) {
      firstFocus.current = false;
      return;
    }
    if (reduceMotion) return;
    readFade.setValue(0);
    Animated.timing(readFade, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [focus, readFade, reduceMotion]);

  const shown = scrub ?? null;
  const focusN = focus ? focusCount ?? bins.reduce((sum, n, i) => (bandOf(i) === BAND_INFO[focus].title ? sum + n : sum), 0) : null;
  const readout =
    shown === null && focus
      ? { big: `${focusN}`, small: `${focusN === 1 ? 'person' : 'people'} · ${BAND_INFO[focus].title}, score ${BAND_INFO[focus].range}` }
      : shown === null
      ? { big: `${total}`, small: total === 1 ? 'person scored' : 'people scored' }
      : { big: `${bins[shown]}`, small: `${bins[shown] === 1 ? 'person' : 'people'} at ${shown * 10}–${shown === BINS - 1 ? 100 : shown * 10 + 9} · ${bandOf(shown)}` };


  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(Math.round(e.nativeEvent.layout.width))} accessible accessibilityRole="image" accessibilityLabel={a11y} accessibilityHint="Drag across to read each score range. Pick a band below to highlight it.">
      <Animated.View style={[styles.readout, { opacity: readFade, transform: [{ translateY: readFade.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }] }]} pointerEvents="none">
        <Text style={styles.big}>{readout.big}</Text>
        <Text style={styles.small} numberOfLines={1}>
          {readout.small}
        </Text>
      </Animated.View>
      {w > 0 && (
        <View style={{ height: HEIGHT, marginTop: -PAD_TOP + 6 }} {...responder.panHandlers}>
          <Animated.View style={[{ width: reveal.interpolate({ inputRange: [0, 1], outputRange: [0, w] }), height: HEIGHT }, styles.clip]}>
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
              {spotRegion && (
                <AnimatedRect
                  x={xAt(spotRegion.from)}
                  y={PAD_TOP - 4}
                  width={xAt(spotRegion.to) - xAt(spotRegion.from)}
                  height={base - PAD_TOP + 4}
                  rx={8}
                  fill={spotRegion.color}
                  opacity={spot.interpolate({ inputRange: [0, 1], outputRange: [0, 0.1] })}
                />
              )}
              {regions.map((r, i) => (
                <AnimatedG key={r.from} clipPath={`url(#clip${r.from})`} opacity={emphasis[i]}>
                  <Path d={area} fill={`url(#fit${r.from})`} />
                  <Path d={line} fill="none" stroke={r.color} strokeWidth={focus === r.key ? 3 : 2} strokeLinejoin="round" strokeLinecap="round" />
                </AnimatedG>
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
      <Text style={styles.hint}>Fit score</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    clip: { overflow: 'hidden' },
    readout: { flexDirection: 'row', alignItems: 'baseline', gap: 6, height: PAD_TOP - 6 },
    big: { fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] },
    small: { fontSize: 13, color: colors.muted, flexShrink: 1 },
    axis: { position: 'absolute', left: 0, right: 0, height: 14 },
    tick: { position: 'absolute', fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] },
    hint: { fontSize: 11, color: colors.muted, textAlign: 'right', marginTop: 2 },
  });
