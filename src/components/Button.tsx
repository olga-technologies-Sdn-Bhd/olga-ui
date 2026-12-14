import { useMemo } from 'react';
import { StyleSheet, Text, ViewStyle } from 'react-native';
import { Pressable } from './Pressable';
import { OlgaSpinner } from './OlgaSpinner';
import { useTheme } from '../theme/ThemeContext';
import { radius } from '../theme/colors';
import { fonts, semibold, touchTarget, typeSize } from '../theme/typography';

// charcoal: Commit / Accept (the theme's main colour, with its own text colour).
// danger: an action that can't be undone (Delete account).
type Variant = 'primary' | 'secondary' | 'ghost' | 'charcoal' | 'danger';

type Props = {
  label: string;
  // Fixed name for analytics (see components/Pressable.tsx).
  track: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: ViewStyle;
  // For a ghost/secondary button placed on a dark/gradient card, where the
  // normal blue-on-blue text+border would be unreadable — forces white.
  onDark?: boolean;
  // Overrides the label colour (e.g. red text on an outlined destructive button).
  labelColor?: string;
};

export function Button({ label, track, accessibilityLabel = label, onPress, variant = 'primary', loading, disabled, small, style, onDark, labelColor }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // Action buttons have a larger target and a different shape from chips.
        base: {
          borderRadius: radius.md,
          paddingVertical: 12,
          paddingHorizontal: 18,
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: touchTarget,
        },
        primary: { backgroundColor: colors.brand },
        charcoal: { backgroundColor: colors.charcoal },
        danger: { backgroundColor: colors.danger },
        secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
        ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.outline },
        ghostOnDark: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' },
        small: { paddingVertical: 10, paddingHorizontal: 14 },
        disabled: { opacity: 0.5 },
        // A gentle press-in, like iOS buttons.
        pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
        label: { fontFamily: fonts.bodyBold, fontWeight: semibold, fontSize: typeSize.body, textAlign: 'center' },
        labelPrimary: { color: colors.onBrand },
        labelCharcoal: { color: colors.onCharcoal },
        labelDanger: { color: colors.onDanger },
        labelSecondary: { color: colors.text },
        labelGhost: { color: colors.brand },
        labelOnDark: { color: colors.white },
        labelSmall: { fontSize: typeSize.supporting },
      }),
    [colors]
  );

  const ghostStyle = onDark ? styles.ghostOnDark : styles.ghost;
  const ghostLabelStyle = onDark ? styles.labelOnDark : styles.labelGhost;

  return (
    <Pressable track={track}
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      style={({ pressed }) => [
        styles.base,
        variant === 'primary' && styles.primary,
        variant === 'charcoal' && styles.charcoal,
        variant === 'danger' && styles.danger,
        variant === 'secondary' && styles.secondary,
        variant === 'ghost' && ghostStyle,
        small && styles.small,
        (disabled || loading) && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <OlgaSpinner
          color={variant === 'primary' ? colors.onBrand : variant === 'charcoal' ? colors.onCharcoal : variant === 'danger' ? colors.onDanger : colors.brand}
        />
      ) : (
        <Text
          style={[
            styles.label,
            variant === 'primary' && styles.labelPrimary,
            variant === 'charcoal' && styles.labelCharcoal,
            variant === 'danger' && styles.labelDanger,
            variant === 'secondary' && styles.labelSecondary,
            variant === 'ghost' && ghostLabelStyle,
            small && styles.labelSmall,
            !!labelColor && { color: labelColor },
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}
