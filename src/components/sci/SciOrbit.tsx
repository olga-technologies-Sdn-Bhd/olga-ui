import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Text as SvgText } from 'react-native-svg';
import type { SciContact } from '../../api/types';
import { displayScore } from '../../sci/score';
import { sciColors } from '../../sci/palette';
import { orbitKind, OrbitKind, stableAngle } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { Avatar } from '../Avatar';
import { useReduceMotion } from './useReduceMotion';

type Props = {
  people: SciContact[]; // already capped (see orbitPeople)
  hidden: number; // how many more there are beyond the map
  selectedId?: string | null;
  onSelect: (c: SciContact) => void;
};

// Each band gets an equal-ish ring, so the narrow Repository range (0-9) is
// still readable; inside a band, a higher score sits closer to the member.
function radiusFor(score: number | null, inner: number, outer: number): number {
  const span = outer - inner;
  const b1 = inner + span * 0.5; // edge of Network (30)
  const b2 = inner + span * 0.8; // edge of Waitlist (10)
  const s = score === null ? 0 : Math.max(0, Math.min(100, score));
  if (s >= 30) return inner + ((100 - s) / 70) * (b1 - inner);
  if (s >= 10) return b1 + ((30 - s) / 20) * (b2 - b1);
  return b2 + ((10 - s) / 10) * (outer - b2);
}

// The member's network as an orbit: they are the orb at the centre and each
// person is a dot; the closer the dot, the stronger the fit. Colour is where
// the relationship stands; a hollow dot is an estimate. Tap a dot for the person.
export function SciOrbit({ people, hidden, selectedId, onSelect }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const SCI_PALETTE = useMemo(() => sciColors(colors), [colors]);
  const [w, setW] = useState(0);
  const size = Math.min(w, 360);
  const c = size / 2;
  const orbSize = 44;
  const inner = orbSize * 0.9;
  const outer = c - 10;

  const kindColor: Record<OrbitKind, string> = {
    connected: SCI_PALETTE.network,
    joined: SCI_PALETTE.joined,
    invited: SCI_PALETTE.invited,
    estimated: SCI_PALETTE.estimated,
  };

  const appear = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!size) return;
    if (reduceMotion) {
      appear.setValue(1);
      return;
    }
    const run = Animated.timing(appear, { toValue: 1, duration: 900, delay: 150, easing: Easing.out(Easing.back(1.2)), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [appear, size, reduceMotion]);

  const dots = useMemo(
    () =>
      people.map((p) => {
        const score = displayScore(p.score);
        const rr = radiusFor(score, inner, outer);
        const a = stableAngle(p.link_id);
        return { p, x: c + rr * Math.cos(a), y: c + rr * Math.sin(a), kind: orbitKind(p) };
      }),
    [people, inner, outer, c]
  );

  const b1 = radiusFor(30, inner, outer);
  const b2 = radiusFor(10, inner, outer);
  const counts = dots.reduce<Record<OrbitKind, number>>((acc, d) => ({ ...acc, [d.kind]: acc[d.kind] + 1 }), { connected: 0, joined: 0, invited: 0, estimated: 0 });
  const a11y = `Network map of ${people.length} people${hidden > 0 ? `, ${hidden} more not shown` : ''}: ${counts.connected} connected, ${counts.joined} joined, ${counts.invited} invited, ${counts.estimated} not on Ol-ga yet. The list below has everyone.`;

  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(Math.round(e.nativeEvent.layout.width))} style={styles.wrap}>
      {size > 0 && (
        <Animated.View
          style={{ width: size, height: size, opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }) }] }}
          accessible
          accessibilityLabel={a11y}
        >
          <Svg width={size} height={size}>
            {/* Band zones, faintest outside. */}
            <Circle cx={c} cy={c} r={outer} fill="none" stroke={colors.line} strokeWidth={1} />
            <Circle cx={c} cy={c} r={b2} fill="none" stroke={colors.line} strokeWidth={1} />
            <Circle cx={c} cy={c} r={b1} fill={colors.surface2} fillOpacity={0.5} stroke={colors.line} strokeWidth={1} />
            <SvgText x={c} y={c - b1 + 13} fontSize={9} fill={colors.muted} textAnchor="middle" letterSpacing={1.2} fontWeight="600">
              NETWORK
            </SvgText>
            <SvgText x={c} y={c - b2 + 12} fontSize={9} fill={colors.muted} textAnchor="middle" letterSpacing={1.2} fontWeight="600">
              WAITLIST
            </SvgText>
            <SvgText x={c} y={c - outer + 12} fontSize={9} fill={colors.muted} textAnchor="middle" letterSpacing={1.2} fontWeight="600">
              REPOSITORY
            </SvgText>
            {dots.map(({ p, x, y, kind }) => {
              const on = p.link_id === selectedId;
              const color = kindColor[kind];
              const hollow = p.is_estimated || kind === 'estimated';
              return (
                <G key={p.link_id} onPress={() => onSelect(p)}>
                  {/* A bigger, invisible target so small dots are easy to tap. */}
                  <Circle cx={x} cy={y} r={14} fill={colors.surface} fillOpacity={0.01} />
                  {on && <Circle cx={x} cy={y} r={11} fill="none" stroke={colors.text} strokeWidth={1.5} />}
                  <Circle
                    cx={x}
                    cy={y}
                    r={5}
                    fill={hollow ? colors.surface : color}
                    stroke={color}
                    strokeWidth={hollow ? 1.5 : 0}
                  />
                </G>
              );
            })}
          </Svg>
          <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
            <Avatar initials="You" own size="md" />
          </View>
        </Animated.View>
      )}

      <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Key color={kindColor.connected} label="Connected" styles={styles} />
        <Key color={kindColor.joined} label="Joined" styles={styles} />
        <Key color={kindColor.invited} label="Invited" styles={styles} />
        <Key color={kindColor.estimated} label="Not on Ol-ga" hollow styles={styles} />
      </View>
      {hidden > 0 && <Text style={styles.more}>Showing your top {people.length}. {hidden} more in the list below.</Text>}
    </View>
  );
}

function Key({ color, label, hollow, styles }: { color: string; label: string; hollow?: boolean; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.key}>
      <View style={[styles.keyDot, hollow ? [styles.keyHollow, { borderColor: color }] : { backgroundColor: color }]} />
      <Text style={styles.keyText}>{label}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { alignItems: 'center', gap: 12 },
    center: { alignItems: 'center', justifyContent: 'center' },
    legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 14, rowGap: 6 },
    key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    keyDot: { width: 10, height: 10, borderRadius: 5 },
    keyHollow: { borderWidth: 2 },
    keyText: { fontSize: 12, color: colors.muted },
    more: { fontSize: 12, color: colors.muted, textAlign: 'center' },
  });
