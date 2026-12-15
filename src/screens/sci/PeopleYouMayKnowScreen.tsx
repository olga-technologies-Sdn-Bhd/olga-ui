import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, newIdempotencyKey, withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { showDialog } from '../../components/DialogHost';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { Screen } from '../../components/Screen';
import { PressScale } from '../../components/sci/PressScale';
import { HomeStackParamList } from '../../navigation/types';
import { useConnectedContacts } from '../../sci/connectedContacts';
import { findMembers, matchingUnavailable, type KnownMember } from '../../sci/contactMatches';
import { connectionProblem, GENERIC_PROBLEM, safeLogLine } from '../../sci/problems';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';
import { commitErrorMessage } from '../../utils/commitText';
import { haptics } from '../../utils/haptics';

type Props = NativeStackScreenProps<HomeStackParamList, 'PeopleYouMayKnow'>;

const report = (what: string, e: unknown) => {
  const line = safeLogLine(what, e);
  if (line) console.warn(line);
};

// The member's contacts who are on Ol-ga and allow being found, each with Add
// (a connection request). Everyone else can be invited.
export function PeopleYouMayKnowScreen({ navigation, route }: Props) {
  const { ventureId } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { all } = useConnectedContacts();
  const [people, setPeople] = useState<KnownMember[] | null>(null);
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);
  const [adding, setAdding] = useState<Set<string>>(new Set());
  // One key per person, kept until their request is sent.
  const keys = useRef<Record<string, string>>({});

  const load = useCallback(async () => {
    setProblem(null);
    setPeople(null);
    try {
      setPeople(await findMembers(all));
    } catch (e) {
      report('Match contacts', e);
      setProblem(
        matchingUnavailable(e)
          ? { text: 'Finding people you know isn’t available yet. You can still invite them.', retry: false }
          : { text: connectionProblem(e) ?? GENERIC_PROBLEM, retry: true },
      );
    }
  }, [all]);

  useEffect(() => {
    load();
  }, [load]);

  const mark = (id: string, relationship: KnownMember['relationship']) =>
    setPeople((list) => list?.map((p) => (p.member_id === id ? { ...p, relationship } : p)) ?? list);

  const add = async (person: KnownMember) => {
    const id = person.member_id;
    if (adding.has(id)) return;
    const key = (keys.current[id] ??= newIdempotencyKey());
    setAdding((s) => new Set(s).add(id));
    try {
      await withRetries((timeoutMs) => coreApi.sendConnectionRequest({ recipient_member_id: id }, { idempotencyKey: key, timeoutMs }));
      delete keys.current[id];
      haptics.success();
      mark(id, 'REQUESTED');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONNECTION_EXISTS') mark(id, 'CONNECTED');
      else {
        report('Add contact', e);
        showDialog("Couldn't send your request", commitErrorMessage(e, 'Something went wrong'), undefined, { icon: CircleAlert, tone: 'danger' });
      }
    } finally {
      setAdding((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  return (
    <Screen onRefresh={load}>
      <BackHeader onBack={() => navigation.goBack()} />
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          People you may know
        </Text>
        <Text style={styles.lead}>Add people already on Ol-ga to grow your network.</Text>
      </View>
      <Button track="share_invite_link" label="Share invite link" variant="secondary" onPress={() => navigation.navigate('Invite', { ventureId })} />

      {problem ? (
        <Card>
          <Text style={styles.body}>{problem.text}</Text>
          {problem.retry && <Button track="try_again" label="Try again" variant="secondary" small onPress={load} style={styles.action} />}
        </Card>
      ) : !people ? (
        <View style={styles.wait} accessible accessibilityLabel="Looking for people you know">
          <OlgaSpinner color={colors.accent} />
          <Text style={styles.sub}>Looking for people you know…</Text>
        </View>
      ) : people.length === 0 ? (
        <Card>
          <Text style={styles.name}>Nobody found yet</Text>
          <Text style={styles.body}>None of your contacts are on Ol-ga, or they haven’t turned on being found. Continue to invite them; you’re connected when they accept.</Text>
        </Card>
      ) : (
        <Card>
          {people.map((p, i) => (
            <View key={p.member_id}>
              {i > 0 && <View style={styles.rule} />}
              <View style={styles.row}>
                <Avatar initials={initialsOf(p.display_name)} memberId={p.member_id} />
                <View style={styles.text}>
                  <Text style={styles.name} numberOfLines={1}>
                    {p.display_name}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {p.headline || (p.contactName && p.contactName !== p.display_name ? `${p.contactName} in your contacts` : 'In your contacts')}
                  </Text>
                </View>
                {p.relationship === 'NONE' ? (
                  <Button track="add_known_member" label="Add" accessibilityLabel={`Add ${p.display_name}`} small loading={adding.has(p.member_id)} onPress={() => add(p)} />
                ) : (
                  <Text style={[styles.state, p.relationship === 'CONNECTED' && styles.connected]}>{p.relationship === 'CONNECTED' ? 'Connected' : 'Requested'}</Text>
                )}
              </View>
            </View>
          ))}
        </Card>
      )}

      <PressScale track="find_me_setting" onPress={() => navigation.navigate('Discovery')} style={styles.linkRow} accessibilityRole="button">
        <Text style={styles.linkText}>Let people who know you find you</Text>
      </PressScale>
      <Button track="continue" label="Continue" onPress={() => navigation.navigate('Invite', { ventureId })} style={styles.continue} />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    head: { gap: 6 },
    title: { fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    lead: { fontSize: typeSize.body, lineHeight: 20, color: colors.muted },
    // Clear of the Go Live button, which rises above the tab bar.
    continue: { marginBottom: 28 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
    text: { flex: 1, gap: 2 },
    name: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    sub: { fontSize: typeSize.supporting, color: colors.muted },
    body: { fontSize: typeSize.body, lineHeight: 20, color: colors.muted, marginTop: 4 },
    state: { fontSize: typeSize.supporting, fontWeight: semibold, color: colors.muted },
    connected: { color: colors.positive },
    action: { marginTop: 12 },
    wait: { alignItems: 'center', gap: 12, paddingVertical: 48 },
    icon: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.tintViolet, alignItems: 'center', justifyContent: 'center' },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 4 },
    linkRow: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
    linkText: { fontSize: typeSize.body, fontWeight: semibold, color: colors.accent },
  });
