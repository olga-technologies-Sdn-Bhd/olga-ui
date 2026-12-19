import { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { CalendarDays, Clock } from 'lucide-react-native';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { Pressable } from '../../components/Pressable';
import { timeOf } from '../../reminders/due';
import { allowExactReminders, exactRemindersAllowed } from '../../reminders/stepReminder';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = {
  visible: boolean;
  due?: string;
  onClose: () => void;
  onSave: (due: string | undefined) => void;
};

// Tomorrow at 9:00, the first suggestion when no date is set.
function tomorrowMorning() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

// The next step's due date and time: a calendar on iPhone, the date and time
// dialogs on Android. Ol-ga reminds the member then.
export function DueSheet({ visible, due, onClose, onSave }: Props) {
  const { colors, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [at, setAt] = useState(() => (due ? new Date(due) : tomorrowMorning()));
  useEffect(() => {
    if (visible) setAt(due && new Date(due).getTime() > Date.now() ? new Date(due) : tomorrowMorning());
  }, [visible, due]);
  const past = at.getTime() <= Date.now();
  // Checked again when the member comes back from the settings screen.
  const [exact, setExact] = useState(true);
  useEffect(() => {
    if (!visible) return;
    exactRemindersAllowed().then(setExact);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && exactRemindersAllowed().then(setExact));
    return () => sub.remove();
  }, [visible]);

  const pick = (mode: 'date' | 'time') =>
    DateTimePickerAndroid.open({
      value: at,
      mode,
      // 12-hour with AM/PM: the 24-hour dial's inner ring (13-24) is easy to tap by mistake.
      is24Hour: false,
      minimumDate: mode === 'date' ? new Date() : undefined,
      onChange: (event, value) => {
        if (event.type !== 'set' || !value) return;
        const next = new Date(at);
        if (mode === 'date') next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate());
        else next.setHours(value.getHours(), value.getMinutes(), 0, 0);
        setAt(next);
      },
    });

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Remind me" subtitle="Ol-ga sends you a reminder on this phone then.">
      {Platform.OS === 'ios' ? (
        <DateTimePicker
          value={at}
          mode="datetime"
          display="inline"
          minimumDate={new Date()}
          themeVariant={scheme === 'dark' ? 'dark' : 'light'}
          accentColor={colors.accent}
          onChange={(_, value) => value && setAt(value)}
        />
      ) : (
        <View style={styles.rows}>
          <Pressable track="sci_due_date" onPress={() => pick('date')} accessibilityRole="button" style={styles.row}>
            <CalendarDays size={18} color={colors.muted} />
            <Text style={styles.rowText}>{at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</Text>
          </Pressable>
          <Pressable track="sci_due_time" onPress={() => pick('time')} accessibilityRole="button" style={styles.row}>
            <Clock size={18} color={colors.muted} />
            <Text style={styles.rowText}>{timeOf(at)}</Text>
          </Pressable>
        </View>
      )}
      {past && <Text style={styles.warn}>Pick a time from now on.</Text>}
      {!exact && (
        <Text style={styles.note}>
          Your phone may send it a few minutes late.{' '}
          <Text style={styles.link} onPress={allowExactReminders} accessibilityRole="link" suppressHighlighting>
            Remind me on the minute
          </Text>
        </Text>
      )}
      <View style={styles.buttons}>
        <Button track="sci_due_save" label="Set reminder" disabled={past} onPress={() => onSave(at.toISOString())} />
        {!!due && <Button track="sci_due_remove" label="Remove date" variant="ghost" onPress={() => onSave(undefined)} />}
      </View>
    </BottomSheet>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    rows: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, overflow: 'hidden' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowText: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    warn: { marginTop: 8, fontSize: 13, color: colors.danger },
    note: { marginTop: 10, fontSize: 13, lineHeight: 18, color: colors.muted },
    link: { color: colors.accent, fontFamily: fonts.bodyBold, fontWeight: semibold },
    buttons: { marginTop: 16, gap: 8 },
  });
