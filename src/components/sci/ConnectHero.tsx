import { Mail, Phone, UserRound, UsersRound } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import { OlgaMark } from '../OlgaMark';

const SIZE = 168;
const C = SIZE / 2;
const INNER = 48;
const OUTER = 74;

// Ol-ga in the middle, the member's people in orbit around it.
export function ConnectHero() {
  const { colors } = useTheme();
  const around = [
    { Icon: UserRound, angle: -62, r: OUTER, size: 38, fill: colors.tintViolet, ink: colors.onTintViolet },
    { Icon: Phone, angle: 28, r: OUTER, size: 34, fill: colors.tintGreen, ink: colors.onTintGreen },
    { Icon: UsersRound, angle: 128, r: OUTER, size: 38, fill: colors.tintPeach, ink: colors.onTintPeach },
    { Icon: Mail, angle: 208, r: OUTER, size: 34, fill: colors.tintAmber, ink: colors.onTintAmber },
  ];
  return (
    <View style={styles.box} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={C} cy={C} r={OUTER} stroke={colors.line} strokeWidth={1} strokeDasharray="4 5" fill="none" />
        <Circle cx={C} cy={C} r={INNER} stroke={colors.line} strokeWidth={1} fill={colors.accentSoft} />
      </Svg>
      <View style={[styles.mark, { backgroundColor: colors.surface, borderColor: colors.line }]}>
        <OlgaMark size={44} />
      </View>
      {around.map(({ Icon, angle, r, size, fill, ink }) => {
        const a = (angle * Math.PI) / 180;
        return (
          <View
            key={angle}
            style={[
              styles.bubble,
              { width: size, height: size, borderRadius: size / 2, left: C + r * Math.cos(a) - size / 2, top: C + r * Math.sin(a) - size / 2, backgroundColor: fill, borderColor: colors.bg },
            ]}
          >
            <Icon size={size * 0.45} color={ink} strokeWidth={2} />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: SIZE, height: SIZE, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  mark: { width: 66, height: 66, borderRadius: 33, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  bubble: { position: 'absolute', borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
});
