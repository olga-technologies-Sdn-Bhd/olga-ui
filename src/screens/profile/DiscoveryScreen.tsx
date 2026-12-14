import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ChevronRight, CircleAlert, Mail, Phone } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { showDialog } from '../../components/DialogHost';
import { GoLiveMark } from '../../components/GoLiveMark';
import { Screen } from '../../components/Screen';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { HomeStackParamList } from '../../navigation/types';
import { discoveryProblem } from '../../sci/discovery';
import { safeLogLine } from '../../sci/problems';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Discovery'>;

type Setting = { find_by_phone: boolean; find_by_email: boolean; etag: string };

// Who can find the member by their phone number or email. Both are off until
// the member turns them on.
export function DiscoveryScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [setting, setSetting] = useState<Setting | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<'find_by_phone' | 'find_by_email' | null>(null);
  const pendingWrite = useRef(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const p = await withRetries((timeoutMs) => coreApi.getDiscoveryPreference({ timeoutMs }));
      setSetting({ find_by_phone: p.find_by_phone, find_by_email: p.find_by_email, etag: p.etag });
    } catch (e) {
      const line = safeLogLine('Load discovery preference', e);
      if (line) console.warn(line);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const change = async (key: 'find_by_phone' | 'find_by_email') => {
    if (!setting || pendingWrite.current) return;
    pendingWrite.current = true;
    const next = { find_by_phone: setting.find_by_phone, find_by_email: setting.find_by_email, [key]: !setting[key] };
    setSaving(key);
    try {
      const saved = await coreApi.updateDiscoveryPreference(next, setting.etag);
      setSetting({ find_by_phone: saved.find_by_phone, find_by_email: saved.find_by_email, etag: saved.etag });
    } catch (e) {
      const problem = discoveryProblem(e);
      const line = safeLogLine('Save discovery preference', e);
      if (line) console.warn(line);
      showDialog("Couldn't save that", problem.message, undefined, { icon: CircleAlert, tone: 'danger' });
      if (problem.stale) await load();
    } finally {
      pendingWrite.current = false;
      setSaving(null);
    }
  };

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Who can see me" chevron />
      <Text style={styles.intro}>Contact discovery is off by default. Choose whether people who already have your phone number or email can find you.</Text>
      <View style={styles.sectionGroup}>
        <Text style={styles.section} accessibilityRole="header">CONTACT DISCOVERY</Text>
        {failed ? (
          <Card>
            <Text style={styles.body}>Couldn't load your discovery settings.</Text>
            <Button track="try_again" label="Try again" variant="secondary" small onPress={load} style={styles.action} />
          </Card>
        ) : !setting ? (
          <View style={styles.feedback} accessibilityLiveRegion="polite">
            <OlgaSpinner color={colors.accent} />
            <Text style={styles.sub}>Loading settings…</Text>
          </View>
        ) : (
          <>
            <View style={styles.row}>
              <View style={styles.icon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Phone size={18} color={colors.text} strokeWidth={1.8} />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.label}>Phone number</Text>
                <Text style={styles.sub}>People who have your number saved</Text>
              </View>
              <ToggleSwitch track="find_me_by_phone_number" on={setting.find_by_phone} onToggle={() => change('find_by_phone')} label="Find me by phone number" disabled={saving !== null} busy={saving === 'find_by_phone'} />
            </View>
            <View style={styles.row}>
              <View style={styles.icon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Mail size={18} color={colors.text} strokeWidth={1.8} />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.label}>Email</Text>
                <Text style={styles.sub}>People who have your email saved</Text>
              </View>
              <ToggleSwitch track="find_me_by_email" on={setting.find_by_email} onToggle={() => change('find_by_email')} label="Find me by email" disabled={saving !== null} busy={saving === 'find_by_email'} />
            </View>
            {saving && (
              <View style={styles.feedback} accessibilityLiveRegion="polite">
                <OlgaSpinner color={colors.accent} />
                <Text style={styles.sub}>Saving…</Text>
              </View>
            )}
          </>
        )}
      </View>
      <View style={styles.sectionGroup}>
        <Text style={styles.section} accessibilityRole="header">GO LIVE</Text>
        <Pressable track="discovery_go_live"
          accessibilityRole="button"
          onPress={() => navigation.getParent()?.navigate('GoLiveTab', { screen: 'Filters', initial: false })}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.icon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <GoLiveMark size={22} color={colors.text} />
          </View>
          <View style={styles.rowText}>
            <Text style={styles.label}>Match filters</Text>
            <Text style={styles.sub}>Choose which event matches you see</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} importantForAccessibility="no" />
        </Pressable>
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    intro: { fontSize: typeSize.supporting, lineHeight: 20, color: colors.muted },
    sectionGroup: { gap: 4 },
    section: { fontSize: 11.5, fontWeight: semibold, letterSpacing: 0.7, color: colors.muted },
    feedback: { flexDirection: 'row', alignItems: 'center', minHeight: 24, gap: 8, marginTop: 4 },
    body: { fontSize: 13, lineHeight: 19, color: colors.text },
    sub: { fontSize: 12.5, lineHeight: 17.5, color: colors.muted },
    label: { fontSize: 14.5, fontWeight: semibold, color: colors.text },
    action: { marginTop: 10, alignSelf: 'flex-start' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowText: { flex: 1, gap: 2 },
    icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
    pressed: { opacity: 0.7 },
  });
