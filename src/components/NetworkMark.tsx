import Svg, { Circle } from 'react-native-svg';

type Props = { size?: number; color: string; strokeWidth?: number };

// Canonical Network icon from Olga_Assets/03_Icons.
export function NetworkMark({ size = 24, color, strokeWidth = 1.8 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
      <Circle cx="12" cy="12" r="2.4" />
      <Circle cx="12" cy="12" r="6.5" />
      <Circle cx="12" cy="12" r="10" strokeDasharray="2.5 3" />
    </Svg>
  );
}
