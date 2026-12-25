import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import * as Keychain from 'react-native-keychain';
import {
  AccentName,
  DEFAULT_ACCENT,
  DEFAULT_MODE,
  lookFor,
  parseStoredAccent,
  parseStoredMode,
  ThemeMode,
  withAccent,
} from './appearance';
import { ThemeColors } from './colors';
import { Scheme, themeInfo, ThemeName } from './themes';

export type { Scheme, ThemeName } from './themes';
export type { AccentName, ThemeMode } from './appearance';

type ThemeContextValue = {
  colors: ThemeColors;
  // Whether the look in use is light or dark.
  scheme: Scheme;
  // The look in use: Sunrise (Day) or Midnight (Night).
  theme: ThemeName;
  // Profile → Theme: System, Day or Night.
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  // Profile → Colour.
  accent: AccentName;
  setAccent: (accent: AccentName) => void;
};

// Day is the app default. The member's choice (Profile → Theme / Colour) is
// kept on device. Stored via react-native-keychain only because it's the one
// storage module already installed — the values aren't sensitive. The mode
// keeps the old 'olga.theme' key, so a saved look carries over.
const MODE_SERVICE = 'olga.theme';
const ACCENT_SERVICE = 'olga.accent';

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_MODE);
  const [accent, setAccentState] = useState<AccentName>(DEFAULT_ACCENT);

  useEffect(() => {
    Keychain.getGenericPassword({ service: MODE_SERVICE })
      .then((stored) => {
        const saved = stored ? parseStoredMode(stored.password) : null;
        if (saved) setModeState(saved);
      })
      .catch(() => {});
    Keychain.getGenericPassword({ service: ACCENT_SERVICE })
      .then((stored) => {
        const saved = stored ? parseStoredAccent(stored.password) : null;
        if (saved) setAccentState(saved);
      })
      .catch(() => {});
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    Keychain.setGenericPassword(MODE_SERVICE, next, { service: MODE_SERVICE }).catch(() => {});
  }, []);

  const setAccent = useCallback((next: AccentName) => {
    setAccentState(next);
    Keychain.setGenericPassword(ACCENT_SERVICE, next, { service: ACCENT_SERVICE }).catch(() => {});
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const theme = lookFor(mode, system);
    const info = themeInfo(theme);
    const colors = withAccent(info.colors, info.scheme === 'dark', accent);
    return { colors, scheme: info.scheme, theme, mode, setMode, accent, setAccent };
  }, [mode, system, accent, setMode, setAccent]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
