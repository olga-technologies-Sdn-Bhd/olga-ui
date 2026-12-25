import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { SciContact } from '../../api/types';
import { layerColor, layerOf } from '../../sci/layers';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { Avatar } from '../Avatar';

const SIZE = 236;
const R = 92;
const STROKE = 7;
const C = SIZE / 2;
const AROUND = 5;
// Without a goal from Ol-ga (company or organiser accounts): the 150.
const DEFAULT_GOAL = 150;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// The member in the middle: their Social Capital Index, an arc that fills
// towards their goal (the same one Home shows), and the closest people placed
// round the circle in their circle's colour.
export function NetworkRing({ count, goal, people, meInitials }: { count: number | null; goal?: number | null; people: SciContact[]; meInitials: string }) {
  const target = goal && goal > 0 ? goal : DEFAULT_GOAL;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const fill = useRef(new Animated.Value(0)).current;
  const share = Math.min(1, (count ?? 0) / target);
  const length = 2 * Math.PI * R;

  useEffect(() => {
    Animated.timing(fill, { toValue: share, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [share, fill]);

  const around = people.slice(0, AROUND);
  return (
    <View style={styles.box} accessible accessibilityLabel={`Social Capital Index ${count ?? 0} of ${target.toLocaleString('en-US')}`}>
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={C} cy={C} r={R} stroke={colors.tint2} strokeWidth={STROKE} fill="none" />
        <AnimatedCircle
          cx={C}
          cy={C}
          r={R}
          stroke={colors.accent}
          strokeWidth={STROKE}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${length} ${length}`}
          strokeDashoffset={fill.interpolate({ inputRange: [0, 1], outputRange: [length, 0] })}
          transform={`rotate(-90 ${C} ${C})`}
        />
      </Svg>
      <View style={styles.middle}>
        <Avatar own initials={meInitials} size="lg" />
        <Text style={styles.count}>{count === null ? '–' : count.toLocaleString('en-US')}</Text>
        <Text style={styles.of}>SCI™ · of {target.toLocaleString('en-US')}</Text>
      </View>
      {around.map((p, i) => {
        const angle = (-90 + 36 + (i * 360) / AROUND) * (Math.PI / 180);
        const layer = layerOf(p);
        return (
          <View
            key={p.link_id}
            style={[
              styles.person,
              { left: C + R * Math.cos(angle) - 21, top: C + R * Math.sin(angle) - 21, borderColor: layer ? layerColor(layer.key, colors) : colors.bg },
            ]}
          >
            <Avatar initials={initialsOf(p.label)} memberId={p.contact_member_id || undefined} size="sm" />
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    box: { width: SIZE, height: SIZE, alignSelf: 'center' },
    middle: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
    count: { fontFamily: fonts.headingBold, fontSize: 26, fontWeight: semibold, color: colors.text, marginTop: 6, lineHeight: 30 },
    of: { fontSize: 12, color: colors.muted },
    person: { position: 'absolute', width: 42, height: 42, borderRadius: 21, borderWidth: 2.5, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  });
