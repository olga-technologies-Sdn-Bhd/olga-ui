import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BellOff, CalendarDays, ChevronRight, CircleAlert, Handshake, MessageCircle, Settings } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { ApiError, withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import type { NotificationPreference } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { showDialog } from '../../components/DialogHost';
import { GoLiveMark } from '../../components/GoLiveMark';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { HomeStackParamList } from '../../navigation/types';
import { registerDevice } from '../../chat/device';
import { pushAllowed, pushRegistration } from '../../push/push';
import { safeLogLine } from '../../sci/problems';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Notifications'>;

// Each switch turns push on or off for the Core purposes behind it.
const KINDS: { key: string; icon: LucideIcon | typeof GoLiveMark; title: string; sub: string; purposes: string[] }[] = [
  { key: 'messages', icon: MessageCircle, title: 'Messages', sub: 'New messages in your chats', purposes: ['CHAT'] },
  {
    key: 'commits',
    icon: Handshake,
    title: 'Commits and meetings',
    sub: 'Someone wants to meet you, time to meet, and did you meet',
    purposes: ['CONNECTION_REQUEST', 'CONNECTION_ACCEPTED', 'INTRODUCTION_REQUEST', 'MEETING_TIME', 'MEETING_CONFIRM'],
  },
  { key: 'intent', icon: GoLiveMark, title: 'Intent setup', sub: 'Remind me if I remove my goals or processing fails', purposes: ['INTENT_MISSING'] },
  { key: 'review', icon: GoLiveMark, title: 'Review my intent', sub: 'Remind me after 90 days without changing my goals', purposes: ['INTENT_REVIEW'] },
  { key: 'golive', icon: GoLiveMark, title: 'Go Live matches', sub: 'New people who fit what you’re looking for', purposes: ['MATCH'] },
  {
    key: 'events',
    icon: CalendarDays,
    title: 'Events',
    sub: '30 minutes before, when it starts, and any change',
    purposes: ['EVENT_REMINDER', 'EVENT_STARTED', 'EVENT_CANCELLED', 'EVENT_DETAILS_CHANGED', 'HOSTED_EVENT_INVITATION'],
  },
];

// Account > Notifications: what Ol-ga may notify about, and whether this phone
// lets it at all.
export function NotificationsScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // Purposes switched off; a purpose Core has no row for is on.
  const [off, setOff] = useState<Set<string> | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const busy = useRef(false);
  const preferences = useRef(new Map<string, NotificationPreference>());

  const load = useCallback(async () => {
    setFailed(false);
    pushAllowed().then(setAllowed).catch(() => setAllowed(null));
    try {
      const saved = await withRetries((timeoutMs) => coreApi.getNotificationPreferences({ timeoutMs }));
      const disabled = new Set(saved.filter(p => !p.push_enabled).map(p => p.purpose_code));
      preferences.current = new Map(saved.map(p => [p.purpose_code, p]));
      setOff(disabled);
    } catch (e) {
      // Older Core without the list: everything starts on, as it does on the server.
      if (e instanceof ApiError && (e.status === 404 || e.status === 405)) {
        setOff(new Set());
        return;
      }
      const line = safeLogLine('Load notification settings', e);
      if (line) console.warn(line);
      setFailed(true);
    }
  }, []);

  // Again on return from the phone's settings.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const toggle = async (kind: (typeof KINDS)[number]) => {
    if (!off || busy.current) return;
    busy.current = true;
    const turnOn = kind.purposes.some((p) => off.has(p));
    setSaving(kind.key);
    try {
      await Promise.all(kind.purposes.map(async purpose_code => {
        const saved = preferences.current.get(purpose_code);
        const updated = await coreApi.updateNotificationPreference({
          purpose_code,
          push_enabled: turnOn,
          email_enabled: saved?.email_enabled ?? true,
          quiet_start_local: saved?.quiet_start_local,
          quiet_end_local: saved?.quiet_end_local,
          timezone_id: saved?.timezone_id,
        });
        preferences.current.set(purpose_code, updated);
      }));
      const next = new Set(off);
      kind.purposes.forEach((p) => (turnOn ? next.delete(p) : next.add(p)));
      setOff(next);
    } catch (e) {
      const line = safeLogLine('Save notification setting', e);
      if (line) console.warn(line);
      showDialog("Couldn't save that", 'Check your connection and try again.', undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      busy.current = false;
      setSaving(null);
    }
  };

  // Ask again where the phone still allows it; otherwise its settings page.
  const turnOnForPhone = async () => {
    const push = await pushRegistration(true).catch(() => null);
    if (push) {
      setAllowed(true);
      registerDevice(push).catch(() => {});
    } else {
      Linking.openSettings().catch(() => {});
    }
  };

  return (
    <Screen contentStyle={styles.content}>
      <BackHeader onBack={() => navigation.goBack()} title="Notifications" chevron />
      <Text style={styles.intro}>All alerts start on. You can turn any category off here. Message text stays private.</Text>

      {allowed === false && (
        <View style={styles.offCard}>
          <BellOff size={18} color={colors.text} strokeWidth={1.8} />
          <View style={styles.rowText}>
            <Text style={styles.label}>Notifications are off on this phone</Text>
            <Text style={styles.sub}>You won’t hear about Commits, messages or events until you turn them on.</Text>
          </View>
          <Button track="notifications_turn_on" label="Turn on" small onPress={turnOnForPhone} />
        </View>
      )}

      <Text style={styles.section} accessibilityRole="header">NOTIFY ME ABOUT</Text>
      {failed ? (
        <View style={styles.problem}>
          <Text style={styles.sub}>Couldn’t load your settings.</Text>
          <Button track="try_again" label="Try again" variant="secondary" small onPress={load} />
        </View>
      ) : !off ? (
        <View style={styles.feedback} accessibilityLiveRegion="polite">
          <OlgaSpinner color={colors.accent} />
          <Text style={styles.sub}>Loading…</Text>
        </View>
      ) : (
        KINDS.map((kind, i) => {
          const Icon = kind.icon;
          const on = !kind.purposes.some((p) => off.has(p));
          return (
            <View key={kind.key} style={[styles.row, i === KINDS.length - 1 && styles.rowLast]}>
              <View style={styles.icon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {Icon === GoLiveMark ? <GoLiveMark size={20} color={colors.text} /> : <Icon size={18} color={colors.text} strokeWidth={1.8} />}
              </View>
              <View style={styles.rowText}>
                <Text style={styles.label}>{kind.title}</Text>
                <Text style={styles.sub}>{kind.sub}</Text>
              </View>
              <ToggleSwitch track={`notify_${kind.key}`} on={on} onToggle={() => toggle(kind)} label={kind.title} busy={saving === kind.key} disabled={!!saving && saving !== kind.key} />
            </View>
          );
        })
      )}

      {Platform.OS === 'android' && (
        <Pressable track="notifications_phone_settings" onPress={() => Linking.openSettings().catch(() => {})} accessibilityRole="button" style={({ pressed }) => [styles.row, styles.rowLast, styles.phoneRow, pressed && styles.pressed]}>
          <View style={styles.icon}>
            <Settings size={18} color={colors.text} strokeWidth={1.8} />
          </View>
          <View style={styles.rowText}>
            <Text style={styles.label}>Sound and style</Text>
            <Text style={styles.sub}>Sounds, pop-ups and lock screen, in your phone’s settings</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </Pressable>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { gap: 0 },
    intro: { fontSize: 14, lineHeight: 20, color: colors.muted, marginTop: 2, marginBottom: 18 },
    section: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, letterSpacing: 0.8, color: colors.muted, marginBottom: 6 },
    offCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, backgroundColor: colors.accentFill, marginBottom: 20 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowLast: { borderBottomWidth: 0 },
    phoneRow: { marginTop: 14 },
    rowText: { flex: 1, gap: 1 },
    icon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
    label: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 13, lineHeight: 18, color: colors.muted },
    pressed: { opacity: 0.6 },
    feedback: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
    problem: { gap: 10, alignItems: 'flex-start', paddingVertical: 6 },
  });
