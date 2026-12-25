import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pressable } from './Pressable';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';

type Props = {
  track: string;
  on: boolean;
  onToggle: () => void;
  // What the switch controls, for screen readers.
  label?: string;
  disabled?: boolean;
  busy?: boolean;
};

// Matches the prototype's `.switch` / `.switch.on` toggle.
export function ToggleSwitch({ track, on, onToggle, label, disabled, busy }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable track={track}
      onPress={onToggle}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled, busy }}
      style={[styles.target, disabled && styles.disabled]}
    >
      <View style={[styles.track, on && styles.trackOn]}>
        <View style={[styles.knob, on && styles.knobOn]} />
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  target: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.65 },
  track: {
    width: 44,
    height: 26,
    borderRadius: 99,
    backgroundColor: colors.track,
    padding: 3,
    justifyContent: 'center',
  },
  trackOn: { backgroundColor: colors.brand },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.white },
  // On a light-coloured track (Midnight's gold) the knob turns dark to stay visible.
  knobOn: { transform: [{ translateX: 18 }], backgroundColor: colors.onBrand },
});
