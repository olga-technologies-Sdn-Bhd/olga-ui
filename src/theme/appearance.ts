import { ThemeColors } from './colors';
import { ThemeName } from './themes';

// Profile → Theme and Colour, set the way X (Twitter) does it: a mode
// (System, Day or Night) and one accent colour on top of it.

export type ThemeMode = 'system' | 'day' | 'night';
export type AccentName = 'olga' | 'blue' | 'yellow' | 'red' | 'purple' | 'orange' | 'green' | 'black';

export const DEFAULT_MODE: ThemeMode = 'day';
export const DEFAULT_ACCENT: AccentName = 'black';

export const MODES: { name: ThemeMode; label: string }[] = [
  { name: 'system', label: 'System' },
  { name: 'day', label: 'Day' },
  { name: 'night', label: 'Night' },
];

// 'olga' keeps each look's own accent: product blue by day, gold by night.
export const ACCENTS: { name: AccentName; label: string; hex: string | null }[] = [
  { name: 'olga', label: 'Ol-ga', hex: null },
  { name: 'blue', label: 'Blue', hex: '#1D9BF0' },
  { name: 'yellow', label: 'Yellow', hex: '#FFD400' },
  { name: 'red', label: 'Red', hex: '#F91880' },
  { name: 'purple', label: 'Purple', hex: '#7856FF' },
  { name: 'orange', label: 'Orange', hex: '#FF7A00' },
  { name: 'green', label: 'Green', hex: '#00BA7C' },
  { name: 'black', label: 'Black', hex: '#0F1419' },
];

// Black can't be seen on a dark ground, so at night it becomes its opposite.
const BLACK_AT_NIGHT = '#E7E9EA';

export const modeLabel = (m: ThemeMode) => MODES.find((x) => x.name === m)?.label ?? 'Day';
export const accentLabel = (a: AccentName) => ACCENTS.find((x) => x.name === a)?.label ?? 'Ol-ga';

// Day is the Ol-ga product look, Night is Midnight.
export const lookFor = (mode: ThemeMode, system: 'light' | 'dark' | null | undefined): ThemeName =>
  mode === 'night' || (mode === 'system' && system === 'dark') ? 'midnight' : 'sunrise';

// What was saved on the device. Older builds saved a look name (or light/dark).
export function parseStoredMode(value: unknown): ThemeMode | null {
  if (value === 'system' || value === 'day' || value === 'night') return value;
  if (value === 'sunrise' || value === 'harbor' || value === 'lagoon' || value === 'light') return 'day';
  if (value === 'midnight' || value === 'dark') return 'night';
  return null;
}

export function parseStoredAccent(value: unknown): AccentName | null {
  return ACCENTS.some((a) => a.name === value) ? (value as AccentName) : null;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgba = (hex: string, a: number) => `rgba(${rgb(hex).join(',')},${a})`;
// The accent mixed into white, for soft fills on a light ground.
const tintOf = (hex: string, amount: number) =>
  '#' + rgb(hex).map((c) => Math.round(255 - (255 - c) * amount).toString(16).padStart(2, '0')).join('');
// Dark text on light accents (yellow), white on the rest.
const onColour = (hex: string) => {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#101624' : '#FFFFFF';
};

// Swap the look's accent for the chosen one. Green (live) and amber
// (verified) stay as they are. At night the accent is also the main button
// colour, as gold is in Midnight.
export function withAccent(base: ThemeColors, dark: boolean, accent: AccentName): ThemeColors {
  const chosen = ACCENTS.find((a) => a.name === accent)?.hex;
  if (!chosen) return base;
  const hex = accent === 'black' && dark ? BLACK_AT_NIGHT : chosen;
  const on = onColour(hex);
  const soft = dark ? rgba(hex, 0.16) : tintOf(hex, 0.09);
  const shared = {
    accent: hex,
    selected: hex,
    onSelected: on,
    glow: hex,
    orbHalo: hex,
    brandSoft: dark ? rgba(hex, 0.2) : tintOf(hex, 0.09),
    accentSoft: soft,
    accentWash: dark ? rgba(hex, 0.18) : tintOf(hex, 0.09),
    glowSoft: soft,
    glowRing: dark ? rgba(hex, 0.35) : tintOf(hex, 0.16),
    glowRing2: soft,
    glowTop: dark ? rgba(hex, 0.2) : tintOf(hex, 0.09),
    glowTopClear: rgba(dark ? hex : tintOf(hex, 0.09), 0),
  };
  if (!dark) return { ...base, ...shared };
  return {
    ...base,
    ...shared,
    brand: hex,
    onBrand: on,
    outline: hex,
    ink: hex,
    onInk: on,
    charcoal: hex,
    onCharcoal: on,
  };
}
