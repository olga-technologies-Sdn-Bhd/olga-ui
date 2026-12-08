import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { LucideIcon } from 'lucide-react-native';
import { useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TAB_BAR_HEIGHT } from '../components/Screen';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { semibold, touchTarget, typeSize } from '../theme/typography';

export type GlassTab = { icon: LucideIcon; label: string; strong?: boolean; dot?: boolean; accessibilityLabel?: string };

type Props = BottomTabBarProps & { tabs: Record<string, GlassTab>; hidden?: boolean };

export function GlassTabBar({ state, navigation, tabs, hidden }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom, left, right } = useSafeAreaInsets();

  if (hidden) return null;

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(bottom, 8), paddingLeft: left + 8, paddingRight: right + 8 }]}>
      {state.routes.map((route, i) => {
        const tab = tabs[route.name];
        const selected = state.index === i;
        const Icon = tab.icon;
        const color = selected ? colors.accent : colors.muted;

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.accessibilityLabel ?? tab.label}
            onPress={() => {
              const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!selected && !event.defaultPrevented) navigation.navigate(route.name);
            }}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
          >
            <View style={[styles.icon, selected && styles.selected]}>
              <Icon size={21} color={color} strokeWidth={selected || tab.strong ? 2.3 : 1.8} />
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
      backgroundColor: colors.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    tab: { flex: 1, minWidth: 0, minHeight: TAB_BAR_HEIGHT, alignItems: 'center', justifyContent: 'center', paddingVertical: 5, gap: 2 },
    icon: { minWidth: touchTarget, height: 28, borderRadius: Platform.OS === 'android' ? 14 : 9, alignItems: 'center', justifyContent: 'center' },
    selected: { backgroundColor: colors.accentWash },
    label: { fontSize: typeSize.caption, textAlign: 'center' },
    labelSelected: { fontWeight: semibold },
    pressed: { backgroundColor: colors.surface2 },
    dot: { position: 'absolute', top: 1, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brand },
  });
