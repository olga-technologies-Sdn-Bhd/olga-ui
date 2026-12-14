import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../../api/client';
import { coreApi } from '../../api/core';
import type { ProfileBody } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { MemberProfileParams } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { roleLabel } from '../../utils/commitText';
import { getInitials } from '../../utils/initials';

// Registered in both the Home and Chat stacks, so Back returns to where the
// member was.
type Props = NativeStackScreenProps<{ MemberProfile: MemberProfileParams }, 'MemberProfile'>;

// Another member's profile. Ol-ga decides what may be seen (the name only for
// a connection; never email or phone).
export function MemberProfileScreen({ route, navigation }: Props) {
  const { memberId, name, headline } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [profile, setProfile] = useState<ProfileBody | null>(null);
  // 'gone': there is nothing to show this member; trying again won't help.
  const [problem, setProblem] = useState<'failed' | 'gone' | null>(null);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      setProfile(await coreApi.getMember(memberId));
    } catch (e) {
      setProblem(e instanceof ApiError && (e.status === 403 || e.status === 404) ? 'gone' : 'failed');
    }
  }, [memberId]);

  useEffect(() => {
    load();
  }, [load]);

  // What the screen that opened this already knew shows while the rest loads.
  const shownName = profile?.display_name || name;
  const shownHeadline = profile?.headline || headline;
  const details = [
    { label: 'About', text: profile?.professional_summary },
    { label: 'Role', text: roleLabel(profile?.role_category) },
    { label: 'Industry', text: profile?.industries?.map((i) => i.custom_name || i.name).join(', ') },
  ].filter((d) => Boolean(d.text));

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} />

      {problem === 'gone' ? (
        <Text style={styles.note}>This profile isn't available.</Text>
      ) : (
        <>
          <View style={styles.person}>
            <Avatar initials={shownName ? getInitials(shownName) : '?'} size="xl" memberId={memberId} />
            <Text style={styles.name} accessibilityRole="header">
              {shownName ?? 'Your connection'}
            </Text>
            {shownHeadline ? <Text style={styles.note}>{shownHeadline}</Text> : null}
          </View>

          {details.length > 0 && (
            <Card style={styles.details}>
              {details.map((d) => (
                <View key={d.label}>
                  <Text style={styles.label}>{d.label}</Text>
                  <Text style={styles.text}>{d.text}</Text>
                </View>
              ))}
            </Card>
          )}

          {!profile && !problem && <Text style={styles.note}>Loading profile…</Text>}
          {problem === 'failed' && (
            <>
              <Text style={styles.note} accessibilityLiveRegion="polite">
                Couldn't load this profile.
              </Text>
              <Button track="try_again" label="Try again" variant="secondary" onPress={load} />
            </>
          )}
        </>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    person: { alignItems: 'center', gap: 8 },
    name: { fontFamily: fonts.headingExtraBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text, textAlign: 'center' },
    note: { fontSize: typeSize.supporting, color: colors.muted, textAlign: 'center' },
    details: { gap: 16 },
    label: { fontFamily: fonts.monoBold, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: colors.muted, fontWeight: semibold, marginBottom: 4 },
    text: { fontSize: typeSize.body, color: colors.text },
  });
