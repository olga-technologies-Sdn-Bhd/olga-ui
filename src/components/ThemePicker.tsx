import { ChevronRight, Contrast, LucideIcon, Moon, Palette, Sun, SunMoon, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from './Pressable';
import { ACCENTS, accentLabel, MODES, modeLabel, ThemeMode } from '../theme/appearance';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { themeInfo } from '../theme/themes';
import { fonts, semibold } from '../theme/typography';

const MODE_ICONS: Record<ThemeMode, LucideIcon> = { system: Contrast, day: Sun, night: Moon };

// Profile → Theme and Colour, as X (Twitter) does it: two rows showing the
// current value; each opens a sheet with a radio list and a Done button.
// The choice applies as soon as it is tapped.
export function ThemePicker() {
  const { colors, mode, setMode, accent, setAccent, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [sheet, setSheet] = useState<'theme' | 'colour' | null>(null);
  // The 'Ol-ga' swatch shows the look's own accent (blue by day, gold by night).
  const olgaHex = themeInfo(scheme === 'dark' ? 'midnight' : 'sunrise').colors.accent;

  return (
    <>
      <SettingRow icon={SunMoon} label="Theme" value={modeLabel(mode)} onPress={() => setSheet('theme')} track="theme_open" styles={styles} colors={colors} />
      <View style={styles.divider} />
      <SettingRow icon={Palette} label="Colour" value={accentLabel(accent)} onPress={() => setSheet('colour')} track="accent_open" styles={styles} colors={colors} />

      <PickSheet visible={sheet === 'theme'} title="Theme" onClose={() => setSheet(null)} styles={styles}>
        {MODES.map((m) => {
          const Icon = MODE_ICONS[m.name];
          return (
            <RadioRow key={m.name} label={m.label} selected={mode === m.name} onPress={() => setMode(m.name)} track="theme_pick" styles={styles}>
              <Icon size={19} color={colors.text} strokeWidth={2} />
            </RadioRow>
          );
        })}
      </PickSheet>

      <PickSheet visible={sheet === 'colour'} title="Colour" onClose={() => setSheet(null)} styles={styles}>
        {ACCENTS.map((a) => (
          <RadioRow key={a.name} label={a.label} selected={accent === a.name} onPress={() => setAccent(a.name)} track="accent_pick" styles={styles}>
            <View style={[styles.swatch, { backgroundColor: a.hex ?? olgaHex }, a.name === 'black' && styles.swatchEdge]} />
          </RadioRow>
        ))}
      </PickSheet>
    </>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function SettingRow({ icon: Icon, label, value, onPress, track, styles, colors }: {
  icon: LucideIcon;
  label: string;
  value: string;
  onPress: () => void;
  track: string;
  styles: Styles;
  colors: ThemeColors;
}) {
  return (
    <Pressable track={track}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowIcon}>
        <Icon size={18} color={colors.text} strokeWidth={1.9} />
      </View>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
      <ChevronRight size={18} color={colors.muted} />
    </Pressable>
  );
}

function PickSheet({ visible, title, onClose, styles, children }: {
  visible: boolean;
  title: string;
  onClose: () => void;
  styles: Styles;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <Pressable track="sheet_dismiss" style={styles.backdrop} onPress={onClose}>
        <Pressable track={null} style={[styles.sheet, { marginBottom: 12 + bottom }]} onPress={() => {}}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <Pressable track="sheet_close" onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <X size={20} color={colors.text} strokeWidth={2} />
            </Pressable>
          </View>
          <View style={styles.sheetLine} />
          <View style={styles.options} accessibilityRole="radiogroup">
            {children}
          </View>
          <Pressable track="sheet_done"
            onPress={onClose}
            accessibilityRole="button"
            style={({ pressed }) => [styles.done, pressed && styles.pressed]}
          >
            <Text style={styles.doneLabel}>Done</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function RadioRow({ label, selected, onPress, track, styles, children }: {
  label: string;
  selected: boolean;
  onPress: () => void;
  track: string;
  styles: Styles;
  children: React.ReactNode;
}) {
  return (
    <Pressable track={track}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.option, pressed && styles.pressed]}
    >
      <View style={styles.optionLead}>{children}</View>
      <Text style={styles.optionLabel}>{label}</Text>
      <View style={[styles.radio, selected && styles.radioOn]}>
        {selected && <View style={styles.radioDot} />}
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, minHeight: 44 },
    rowIcon: { width: 20, alignItems: 'center' },
    label: { flex: 1, fontSize: 14, color: colors.text },
    value: { fontSize: 12.5, color: colors.muted },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 32 },
    pressed: { opacity: 0.7 },

    backdrop: { flex: 1, backgroundColor: 'rgba(15,12,20,0.45)', justifyContent: 'flex-end' },
    // A compact sheet, like X's display settings.
    sheet: {
      marginHorizontal: 10,
      backgroundColor: colors.surface,
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 14,
    },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sheetTitle: { fontFamily: fonts.headingExtraBold, fontSize: 17, fontWeight: semibold, color: colors.text },
    sheetLine: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginTop: 12, marginBottom: 4 },
    options: { marginBottom: 10 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 44 },
    optionLead: { width: 22, alignItems: 'center' },
    optionLabel: { flex: 1, fontSize: 14.5, color: colors.text },
    swatch: { width: 20, height: 20, borderRadius: 10 },
    // Keeps the black swatch visible on the night sheet.
    swatchEdge: { borderWidth: 1, borderColor: colors.tintLine },
    radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.8, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
    radioOn: { borderColor: colors.text },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.text },
    // Done: the inverse of the sheet, white on dark and black on light, as on X.
    done: { minHeight: 44, borderRadius: 22, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
    doneLabel: { fontFamily: fonts.bodyBold, fontSize: 14.5, fontWeight: semibold, color: colors.bg },
  });
