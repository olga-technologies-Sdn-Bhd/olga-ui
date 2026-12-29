import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ChevronRight, CircleAlert, Eye, FileText, Lock, Mail, MapPin, Phone, Smartphone, User } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { showDialog } from '../../components/DialogHost';
import { GoLiveMark } from '../../components/GoLiveMark';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { useNearby } from '../../context/NearbyContext';
import { useLive } from '../../context/LiveContext';
import { CommitFrom, usePrefs } from '../../context/PrefsContext';
import { HomeStackParamList } from '../../navigation/types';
import { discoveryProblem } from '../../sci/discovery';
import { safeLogLine } from '../../sci/problems';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Discovery'>;

type Setting = { find_by_phone: boolean; find_by_email: boolean; etag: string };

const FIT_LEVELS = [50, 70, 90];
const COMMIT_FROM: { value: CommitFrom; label: string }[] = [
  { value: 'fits', label: 'Anyone who fits' },
  { value: 'above70', label: '70%+' },
  { value: 'sci', label: 'Only my SCI™' },
];

// Contact discovery is separate from Go Live visibility. The Go Live fit level is
// the match filter; pausing ends any live sharing and asks before the next.
// Contact discovery, visibility and intent audience are independently versioned.
export function DiscoveryScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { prefs, setFilters, setPrivacy } = usePrefs();
  const { isLive, updateVisibility, refreshStatus, visibilityConfirmed, runMatching } = useLive();
  const { setAvailable } = useNearby();
  const privacyWrite = useRef(false);
  const [privacySaving, setPrivacySaving] = useState(false);
  const [audienceVersion, setAudienceVersion] = useState<string | null>(null);
  const loadAudience = useCallback(async () => {
    try {
      const field = (await coreApi.intentVisibility()).items.find(item => item.field_code === 'INTENT');
      if (!field) throw new Error('Missing visibility');
      setAudienceVersion(field.e_tag);
      setPrivacy({ showIntent: field.audience === 'CONNECTED' });
    } catch { setAudienceVersion(null); }
  }, [setPrivacy]);
  useEffect(() => { void loadAudience(); }, [loadAudience]);
  const { filters, privacy } = prefs;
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

  // The nearest of 50 / 70 / 90 to the saved filter (Filters allows any value).
  const fit = FIT_LEVELS.reduce((best, l) => (Math.abs(l - filters.minMatch) < Math.abs(best - filters.minMatch) ? l : best));
  const chooseFit = (level: number) => {
    if (level === filters.minMatch) return;
    setFilters({ ...filters, minMatch: level });
    if (isLive) runMatching({ minMatch: level }).catch(() => {});
  };

  const savePrivacy = async (change: { paused?: boolean; commitFrom?: CommitFrom; showIntent?: boolean }) => {
    if (privacyWrite.current) return;
    privacyWrite.current = true;
    setPrivacySaving(true);
    try {
      if (change.paused) await setAvailable(false);
      if (change.showIntent !== undefined) {
        if (!audienceVersion) throw new Error('Unknown intent audience');
        await coreApi.saveIntentVisibility(change.showIntent, audienceVersion);
        await loadAudience();
      } else {
        await updateVisibility(change);
      }
    } catch {
      showDialog('Visibility unconfirmed', 'Check your connection and retry. You may still be visible until the server confirms the change.');
      void refreshStatus();
      void loadAudience();
    } finally {
      privacyWrite.current = false;
      setPrivacySaving(false);
    }
  };

  return (
    <Screen contentStyle={styles.content}>
      <BackHeader onBack={() => navigation.goBack()} title="Who can see me" chevron />
      <Text style={styles.intro}>People with your verified phone number or email can find your profile by default. You can turn either option off below.</Text>

      <Text style={styles.section} accessibilityRole="header">IN GO LIVE, SHOW ME TO</Text>
      <Text style={styles.question}>People who fit my intent at</Text>
      <Segmented options={FIT_LEVELS.map((l) => ({ value: l, label: `${l}%+` }))} value={fit} onChange={chooseFit} styles={styles} track="visibility_fit" />

      <Text style={[styles.section, styles.sectionGap]} accessibilityRole="header">WHO CAN SEND ME A COMMIT</Text>
      <Segmented options={COMMIT_FROM} value={privacy.commitFrom} onChange={(commitFrom) => void savePrivacy({ commitFrom })} styles={styles} track="visibility_commit_from" />

      <Text style={[styles.section, styles.sectionGap]} accessibilityRole="header">VISIBILITY</Text>
      <Row icon={Eye} title="Pause visibility" sub={privacySaving ? 'Saving…' : !visibilityConfirmed ? 'Visibility unconfirmed. Check your connection.' : privacy.paused ? 'You are hidden from live discovery.' : 'Stop Event Live, Anywhere and Nearby.'} styles={styles} colors={colors}>
        <ToggleSwitch track="pause_visibility" on={privacy.paused} onToggle={() => void savePrivacy({ paused: !privacy.paused })} label="Pause visibility" />
      </Row>
      <Row
        icon={GoLiveMark}
        title="Match filters"
        sub="Who you look for, industries and seniority"
        onPress={() => navigation.getParent()?.navigate('GoLiveTab', { screen: 'Filters', initial: false })}
        styles={styles}
        colors={colors}
      >
        <ChevronRight size={18} color={colors.muted} />
      </Row>
      <Row icon={MapPin} title="Location" sub="Shown only as ‘at this event’ or ‘nearby’. Exact location is never shown or stored" styles={styles} colors={colors} last>
        <Lock size={17} color={colors.positive} strokeWidth={2} />
      </Row>

      <Text style={[styles.section, styles.sectionGap]} accessibilityRole="header">WHAT OTHERS SEE AFTER ACCEPTING</Text>
      <Row icon={User} title="Name, photo, role, company" sub="Always shown after acceptance" styles={styles} colors={colors} />
      <Row icon={FileText} title="My intent" sub={audienceVersion ? 'Shown to people I’ve met' : 'Couldn’t confirm this setting. Tap to retry.'} styles={styles} colors={colors}>
        <ToggleSwitch track="show_my_intent" on={privacy.showIntent} onToggle={() => void savePrivacy({ showIntent: !privacy.showIntent })} label="Show my intent" />
      </Row>
      <Row icon={Smartphone} title="Phone number" sub="Never shared. You chat inside Ol-ga" styles={styles} colors={colors} last>
        <Lock size={17} color={colors.positive} strokeWidth={2} />
      </Row>

      <Text style={[styles.section, styles.sectionGap]} accessibilityRole="header">FIND ME BY CONTACT</Text>
      {failed ? (
        <View style={styles.problem}>
          <Text style={styles.sub}>Couldn’t load these settings.</Text>
          <Button track="try_again" label="Try again" variant="secondary" small onPress={load} />
        </View>
      ) : !setting ? (
        <View style={styles.feedback} accessibilityLiveRegion="polite">
          <OlgaSpinner color={colors.accent} />
          <Text style={styles.sub}>Loading…</Text>
        </View>
      ) : (
        <>
          <Row icon={Phone} title="Phone number" sub="People who have your number saved can find you" styles={styles} colors={colors}>
            <ToggleSwitch track="find_me_by_phone_number" on={setting.find_by_phone} onToggle={() => change('find_by_phone')} label="Find me by phone number" disabled={saving !== null} busy={saving === 'find_by_phone'} />
          </Row>
          <Row icon={Mail} title="Email" sub="People who have your email saved can find you" styles={styles} colors={colors} last>
            <ToggleSwitch track="find_me_by_email" on={setting.find_by_email} onToggle={() => change('find_by_email')} label="Find me by email" disabled={saving !== null} busy={saving === 'find_by_email'} />
          </Row>
        </>
      )}
    </Screen>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function Segmented<T extends string | number>({ options, value, onChange, styles, track }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; styles: Styles; track: string }) {
  return (
    <View style={styles.segmented} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable track={track} key={String(o.value)} onPress={() => onChange(o.value)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.segment, on && styles.segmentOn]}>
            <Text style={[styles.segmentText, on && styles.segmentTextOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type IconLike = LucideIcon | typeof GoLiveMark;

function Row({ icon: Icon, title, sub, onPress, children, styles, colors, last }: { icon: IconLike; title: string; sub: string; onPress?: () => void; children?: React.ReactNode; styles: Styles; colors: ThemeColors; last?: boolean }) {
  const body = (
    <>
      <View style={styles.icon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {Icon === GoLiveMark ? <GoLiveMark size={20} color={colors.text} /> : <Icon size={18} color={colors.text} strokeWidth={1.8} />}
      </View>
      <View style={styles.rowText}>
        <Text style={styles.label}>{title}</Text>
        <Text style={styles.sub}>{sub}</Text>
      </View>
      {children}
    </>
  );
  const style = [styles.row, last && styles.rowLast];
  return onPress ? (
    <Pressable track="visibility_row" onPress={onPress} accessibilityRole="button" style={({ pressed }) => [...style, pressed && styles.pressed]}>
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { gap: 0 },
    intro: { fontSize: 14, lineHeight: 20, color: colors.muted, marginTop: 2, marginBottom: 18 },
    section: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, letterSpacing: 0.8, color: colors.muted, marginBottom: 6 },
    sectionGap: { marginTop: 22 },
    question: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text, marginBottom: 10 },
    segmented: { flexDirection: 'row', backgroundColor: colors.accentFill, borderRadius: 12, padding: 3 },
    segment: { flex: 1, minHeight: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
    segmentOn: { backgroundColor: colors.bg, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
    segmentText: { fontSize: 14, color: colors.text, textAlign: 'center' },
    segmentTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowLast: { borderBottomWidth: 0 },
    rowText: { flex: 1, gap: 1 },
    icon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
    label: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 13, lineHeight: 18, color: colors.muted },
    pressed: { opacity: 0.6 },
    feedback: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
    problem: { gap: 10, alignItems: 'flex-start', paddingVertical: 6 },
  });
