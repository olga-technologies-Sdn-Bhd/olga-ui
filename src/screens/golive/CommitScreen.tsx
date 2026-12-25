import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { CommitQuota, CommitWhen, MeetingSpot } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ClosingOlgaMark } from '../../components/ClosingOlgaMark';
import { Pill } from '../../components/Pill';
import { ReportMemberLink, ReportMemberSheet } from '../../components/ReportMemberSheet';
import { Screen } from '../../components/Screen';
import { useLive } from '../../context/LiveContext';
import { GoLiveStackParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { commitErrorMessage, THEIR_CHOICE_LABEL, WHEN_LABELS } from '../../utils/commitText';
import { MatchSummary } from './LiveMatchesScreen';
import { haptics } from '../../utils/haptics';

type Props = NativeStackScreenProps<GoLiveStackParamList, 'Commit'>;

const WHEN_ORDER: CommitWhen[] = ['NOW', 'IN_10_MIN', 'NEXT_BREAK', 'AFTER_SESSION'];
const THEIR_CHOICE = 'THEIR_CHOICE';

// Board 16. A commitment to a short meeting here, while both are in the room.
// Not a connection request. Five per person per room; expires when the room
// closes; the receiver sees role, intent, score and plan, never the name.
export function CommitScreen({ route, navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { activeEvent, matches, committedIds, markCommitted } = useLive();
  const { memberId, meetAgain, displayName, attemptId } = route.params;
  const [reporting, setReporting] = useState(false);
  const card = matches?.find((m) => m.match.member_id === memberId);
  const eventId = activeEvent?.eventId;
  const [spots, setSpots] = useState<MeetingSpot[]>([]);
  const [quota, setQuota] = useState<CommitQuota | null>(null);
  const [where, setWhere] = useState(THEIR_CHOICE);
  const [when, setWhen] = useState<CommitWhen>('IN_10_MIN');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notLive, setNotLive] = useState(false);
  const [duplicate, setDuplicate] = useState(!meetAgain && committedIds.includes(memberId));
  const [sent, setSent] = useState(false);
  // One key per Commit: reused if the same send is retried.
  const sendKey = useRef(newIdempotencyKey());
  useEffect(() => {
    if (!attemptId) return;
    sendKey.current = attemptId;
    setSent(false);
    setDuplicate(false);
    setError(null);
    setNotLive(false);
  }, [attemptId]);

  useEffect(() => {
    if (!eventId) return;
    coreApi.getMeetingSpots(eventId).then(setSpots).catch(() => setSpots([]));
    coreApi.getCommitQuota(eventId).then(setQuota).catch(() => {});
  }, [eventId]);

  async function send() {
    if (!eventId) return;
    setSending(true);
    setError(null);
    setNotLive(false);
    try {
      const result = await coreApi.sendCommit(
        {
          recipient_member_id: memberId,
          context_id: eventId,
          ...(card?.match.match_result_id != null ? { match_result_id: card.match.match_result_id } : {}),
          plan: { where: where === THEIR_CHOICE ? { type: 'THEIR_CHOICE' } : { type: 'SPOT', spot_id: where }, when },
        },
        { idempotencyKey: sendKey.current }
      );
      setQuota((q) => ({ limit: q?.limit ?? 5, used: (q?.limit ?? 5) - result.commits_remaining, remaining: result.commits_remaining }));
      markCommitted(memberId);
      haptics.success();
      setSent(true);
    } catch (e) {
      if (__DEV__ && e instanceof ApiError) console.warn(`Send commit failed (${e.code}), correlation_id=${e.correlationId ?? 'none'}`);
      if (e instanceof ApiError && e.code === 'COMMIT_ALREADY_SENT') {
        markCommitted(memberId);
        setDuplicate(true);
      }
      if (e instanceof ApiError && e.code === 'COMMIT_SENDER_NOT_LIVE') setNotLive(true);
      if (e instanceof ApiError && e.code === 'COMMIT_LIMIT_REACHED') setQuota((q) => (q ? { ...q, used: q.limit, remaining: 0 } : q));
      // A network or gateway failure may follow a successful insert. Preserve the key.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)
        sendKey.current = newIdempotencyKey();
      setError(commitErrorMessage(e, "Couldn't send your meeting request"));
    } finally {
      setSending(false);
    }
  }

  const limit = quota?.limit ?? 5;
  const remaining = quota?.remaining;
  const noneLeft = remaining === 0;

  return (
    <Screen contentStyle={sent && styles.confirmationPage}>
      <BackHeader onBack={() => navigation.goBack()} title={sent ? undefined : 'Commit'} />
      {sent ? (
        <View style={styles.confirmation}>
          <ClosingOlgaMark size={104} color={colors.text} dotColor="#1D9BF0" />
          <Text style={styles.h2} accessibilityRole="header">Commit sent</Text>
          <Text style={[styles.sub, styles.center]}>{meetAgain ? 'Your existing chat stays available.' : 'If they accept, you both see names and can chat.'}</Text>
          {!!activeEvent && <Text style={[styles.sub, styles.center]}>Unanswered requests expire when the event ends.</Text>}
        </View>
      ) : (
        <>
          {card ? (
            <Card>
              <MatchSummary card={card} />
              <ReportMemberLink track="report" onPress={() => setReporting(true)} />
            </Card>
          ) : <Text style={styles.sub}>{meetAgain ? `Meet again with ${displayName || 'your contact'}` : 'This person is no longer available.'}</Text>}
          <Text style={styles.sectionTitle}>Where</Text>
          <View style={styles.tags}>
            {spots.map((s) => (
              <Pill track="commit_place" key={s.spot_id} label={s.label} tone={where === s.spot_id ? 'active' : 'default'} onPress={() => setWhere(s.spot_id)} />
            ))}
            <Pill track="commit_place_their_choice" label={THEIR_CHOICE_LABEL} tone={where === THEIR_CHOICE ? 'active' : 'default'} onPress={() => setWhere(THEIR_CHOICE)} />
          </View>

          <Text style={styles.sectionTitle}>When</Text>
          <View style={styles.tags}>
            {WHEN_ORDER.map((w) => (
              <Pill track="commit_time" key={w} label={WHEN_LABELS[w]} tone={when === w ? 'active' : 'default'} onPress={() => setWhen(w)} />
            ))}
          </View>

          <View style={styles.consequence}>
            <Text style={styles.consequenceText}>
              {meetAgain ? 'This is another meeting with your existing contact.' : <>They’ll see your role, what you’re looking for, and your meeting plan. Your name is shared only if they <Text style={styles.bold}>accept</Text>.</>}
              {activeEvent ? ' Unanswered requests expire when the event ends.' : ''}
            </Text>
          </View>
        </>
      )}

      {duplicate ? (
        <Text style={styles.sub}>You’ve already sent a request to this person. No new Commit was sent.</Text>
      ) : error && <Text style={styles.error}>{error}</Text>}
      {notLive && (
        <Button track="go_live" label="Go Live" variant="secondary" onPress={() => navigation.navigate('GoLive')} />
      )}

      {sent || duplicate ? (
        <View style={styles.confirmationActions}>
          <Button track="back_to_matches" label="Back to matches" variant="secondary" onPress={() => navigation.goBack()} />
          {!!card && <ReportMemberLink track="report" onPress={() => setReporting(true)} />}
        </View>
      ) : (
        <>
          {remaining !== undefined && <Text style={styles.sub}>{remaining} of {limit} Commits left</Text>}
          <Button track="send_commit"
            label="Send Commit"
            variant="charcoal"
            loading={sending}
            disabled={(!card && !meetAgain) || !eventId || noneLeft}
            onPress={send}
          />
        </>
      )}
      <ReportMemberSheet visible={reporting} onClose={() => setReporting(false)} target={{ memberId }} who={card?.profile?.headline} />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    eyebrow: { flex: 1, fontFamily: fonts.monoBold, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: colors.muted, fontWeight: semibold },
    h2: { fontFamily: fonts.headingExtraBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    sub: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, marginTop: 4 },
    sectionTitle: { fontFamily: fonts.bodyBold, fontSize: typeSize.body, color: colors.text, fontWeight: semibold, marginTop: 6 },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    consequence: { backgroundColor: colors.accentSoft, borderRadius: radius.md, padding: 14, marginTop: 6 },
    confirmationPage: { flexGrow: 1 },
    confirmation: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 24 },
    confirmationActions: { gap: 8 },
    center: { textAlign: 'center' },
    consequenceText: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.text },
    bold: { fontWeight: semibold },
    error: { fontSize: 12, color: colors.danger, textAlign: 'center' },
  });
