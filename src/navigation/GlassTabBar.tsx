import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useMemo } from 'react';
import type { ComponentType } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TAB_BAR_HEIGHT } from '../components/Screen';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { semibold, touchTarget } from '../theme/typography';

type TabIcon = ComponentType<{ size?: number; color: string; strokeWidth?: number }>;

export type GlassTab = { icon: TabIcon; label: string; strong?: boolean; primary?: boolean; dot?: boolean; accessibilityLabel?: string };

type Props = BottomTabBarProps & { tabs: Record<string, GlassTab>; hidden?: boolean };

const RAISED_HEIGHT = 15;

export function GlassTabBar({ state, navigation, tabs, hidden }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom, left, right } = useSafeAreaInsets();

  if (hidden) return null;

  return (
    <View pointerEvents="box-none" style={[styles.bar, { paddingBottom: Math.max(bottom, 8), paddingLeft: left + 8, paddingRight: right + 8 }]}>
      <View pointerEvents="none" style={styles.background} />
      {state.routes.map((route, i) => {
        const tab = tabs[route.name];
        const selected = state.index === i;
        const Icon = tab.icon;
        const color = tab.primary && tab.strong ? colors.positive : selected ? colors.text : colors.muted;
        const iconColor = tab.primary ? (tab.strong ? colors.white : colors.onInk) : colors.text;

        return (
          <Pressable track={route.name}
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.accessibilityLabel ?? tab.label}
            onPress={() => {
              const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!selected && !event.defaultPrevented) navigation.navigate(route.name);
            }}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => [styles.tab, tab.primary && styles.primaryTab, pressed && styles.pressed]}
          >
            <View style={[styles.icon, tab.primary && styles.primaryIcon, tab.primary && tab.strong && styles.primaryIconLive]}>
              <Icon size={tab.primary ? 31 : 22} color={iconColor} strokeWidth={selected || tab.strong ? 2.6 : 1.7} />
              {tab.dot && <View style={styles.dot} importantForAccessibility="no" />}
            </View>
            <Text style={[styles.label, { color }, selected && styles.labelSelected]} maxFontSizeMultiplier={1.4}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    bar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      alignItems: 'flex-end',
    },
    background: {
      position: 'absolute',
      top: RAISED_HEIGHT,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: colors.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    tab: { flex: 1, minWidth: 0, minHeight: TAB_BAR_HEIGHT, alignItems: 'center', justifyContent: 'center', paddingVertical: 5, gap: 2 },
    primaryTab: { minHeight: TAB_BAR_HEIGHT + RAISED_HEIGHT, justifyContent: 'flex-start', paddingTop: 0 },
    icon: { minWidth: touchTarget, height: 28, alignItems: 'center', justifyContent: 'center' },
    primaryIcon: {
      width: 50,
      height: 50,
      borderRadius: 25,
      marginBottom: 1,
      backgroundColor: colors.ink,
      borderWidth: 3,
      borderColor: colors.surface,
    },
    primaryIconLive: { backgroundColor: colors.liveFill },
    label: { fontSize: 11, textAlign: 'center' },
    labelSelected: { fontWeight: semibold },
    pressed: { backgroundColor: colors.surface2 },
    dot: { position: 'absolute', top: 1, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brand },
  });
