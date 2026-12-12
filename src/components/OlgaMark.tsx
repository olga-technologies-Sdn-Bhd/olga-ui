import Svg, { Circle, G, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeContext';

type Props = { size: number; color?: string };

// Canonical O mark from Olga_Assets/01_Logo. Keeping it as native SVG lets
// the same geometry scale cleanly everywhere Ol-ga speaks.
export function OlgaMark({ size, color }: Props) {
  const { colors } = useTheme();
  const ink = color ?? colors.text;

  return (
    <Svg width={size} height={size} viewBox="0 0 400 400" accessibilityLabel="Ol-ga">
      <G fill={ink}>
        <Circle cx="200" cy="50" r="12" />
        <Circle cx="251.3" cy="59.05" r="12" />
        <Circle cx="296.42" cy="85.09" r="12" />
        <Circle cx="329.9" cy="125" r="12" />
        <Circle cx="347.72" cy="173.95" r="12" />
        <Circle cx="200" cy="200" r="30" />
      </G>
      <G fill="none" stroke={ink} strokeWidth="24" strokeLinecap="round">
        <Path d="M346.72 231.19A150 150 0 0 1 339.08 256.19" />
        <Path d="M322.87 286.04A150 150 0 0 1 286.04 322.87" />
        <Path d="M256.19 339.08A150 150 0 0 1 179.12 348.54" />
        <Path d="M146.24 340.04A150 150 0 0 1 148.70 59.05" />
      </G>
    </Svg>
  );
}
