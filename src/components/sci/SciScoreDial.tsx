import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { sciColors } from '../../sci/palette';
import { useTheme } from '../../theme/ThemeContext';
import { semibold } from '../../theme/typography';

type Props = { score: number | null; band?: string | null; estimated?: boolean; size?: number };

// A small ring that fills with the person's score, coloured by the server's
// band: green for Network, gold for Waitlist, grey for Repository. An estimate
// is drawn faint, so it reads as "not yet confirmed".
export function SciScoreDial({ score, band, estimated, size = 44 }: Props) {
  const { colors } = useTheme();
  const stroke = Math.max(3, Math.round(size * 0.09));
  const r = (size - stroke) / 2;
  const c = size / 2;
  const circumference = 2 * Math.PI * r;
  const p0 = sciColors(colors);
  const tone = band === 'NETWORK' ? p0.network : band === 'WAITLIST' ? p0.waitlist : p0.repository;
  const p = score === null ? 0 : Math.max(0, Math.min(100, score)) / 100;

  return (
    <View style={{ width: size, height: size }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Svg width={size} height={size}>
        <Circle cx={c} cy={c} r={r} stroke={colors.surface2} strokeWidth={stroke} fill="none" />
        {p > 0 && (
          <G rotation={-90} origin={`${c}, ${c}`}>
            <Circle
              cx={c}
              cy={c}
              r={r}
              stroke={tone}
              strokeWidth={stroke}
              fill="none"
              strokeLinecap="round"
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={circumference * (1 - p)}
              opacity={estimated ? 0.45 : 1}
            />
          </G>
        )}
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Text style={{ fontSize: Math.round(size * (score !== null && score >= 100 ? 0.27 : 0.32)), fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] }}>{score === null ? '–' : score}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ center: { alignItems: 'center', justifyContent: 'center' } });
