import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import qrcode from 'qrcode-generator';

const QUIET = 4; // the blank border scanners need, in modules

// Always dark on white, in every theme: many scanners can't read an inverted code.
export function QrCode({ value, size, accessibilityLabel }: { value: string; size: number; accessibilityLabel: string }) {
  const { path, span } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(value);
    code.make();
    const n = code.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (code.isDark(r, c)) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
    return { path: d, span: n + QUIET * 2 };
  }, [value]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${span} ${span}`} accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Rect width={span} height={span} rx={2} fill="#FFFFFF" />
      <Path d={path} fill="#171310" />
    </Svg>
  );
}
