import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, REQUEST_CANCELLED } from '../../api/client';
import { MatchCard, MatchingError } from '../../api/matching';
import { BackHeader } from '../../components/BackHeader';
import { MATCH_LIMIT } from '../../config/env';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { MatchingProgress } from '../../components/MatchingProgress';
import { RELEVANCE_EXPLANATION, relevanceLabel } from '../../utils/relevance';
import { ReportMemberLink, ReportMemberSheet } from '../../components/ReportMemberSheet';
import { Screen } from '../../components/Screen';
import { Silhouette } from '../../components/Silhouette';
import { useLive } from '../../context/LiveContext';
import { GoLiveStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<GoLiveStackParamList, 'LiveMatches'>;

// Every match the server returns (up to MATCH_LIMIT), strongest first. Never
// padded with weak matches.
const MAX_SHOWN = MATCH_LIMIT;

export function topMatches(matches: MatchCard[] | null, passedIds: string[]) {
  return (matches ?? [])
    .filter((m) => !passedIds.includes(m.match.member_id))
    .sort((a, b) => b.match.score - a.match.score)
    .slice(0, MAX_SHOWN);
}

// percent replaces the score in a preview (How you appear), where it differs per viewer.
export function MatchSummary({ card, percent }: { card: MatchCard; percent?: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { match, profile } = card;
  const reason = match.reason_text?.trim();
  return (
    <>
      <View style={styles.row}>
        <Silhouette />
        <View style={styles.flex}>
          <Text style={styles.h3}>{profile?.headline || 'Attendee'}</Text>
          {profile?.role_category && <Text style={styles.sub}>{profile.role_category}</Text>}
        </View>
        <View style={styles.score}><Pill label={percent ?? relevanceLabel(match.score)} tone="positive" /></View>
      </View>
      {!!reason && <Text style={styles.reason}><Text style={styles.h3}>Why this is relevant: </Text>{reason}</Text>}
    </>
  );
}

export function LiveMatchesScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { activeEvent, activeUntil, matches, runMatching, passedIds, pass, committedIds } = useLive();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // The member being reported (SAF-01), if any.
  const [reporting, setReporting] = useState<MatchCard | null>(null);
  const shown = topMatches(matches, passedIds);

  // Go Live already ran matching; only run it here when there's nothing yet.
  const load = useCallback(async () => {
    if (!activeEvent || loading) return;
    setLoading(true);
    setError(null);
    try {
      const found = await runMatching();
      if (!found.length && navigation.isFocused()) navigation.replace('EmptyRoom');
    } catch (e) {
      if (e instanceof ApiError && e.code === REQUEST_CANCELLED) { setError('Search stopped. Return to Go Live to review who can see you.'); return; }
      if (e instanceof MatchingError)
        setError(
          e.reason === 'TIMED_OUT'
            ? 'Matching is delayed. Try again; this is not a no-results response.'
            : e.reason === 'CONSENT_DENIED'
              ? 'Matching is off.'
              : "Couldn't find relevant people right now."
        );
      else setError(e instanceof ApiError && e.status > 0 ? "Couldn't load matches. Try again." : "Couldn't connect. Try again.");
    } finally { setLoading(false); }
  }, [activeEvent, runMatching, navigation, loading]);

  useEffect(() => {
    if (matches === null) load();
    else if (matches.length === 0) navigation.replace('EmptyRoom');
    // Run once on open; later changes come from Go Live / refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen>
      <BackHeader
        onBack={() => navigation.goBack()}
        right={activeUntil ? <Pill label="● LIVE" tone="positive" /> : undefined}
      />
      <View>
        <Text style={styles.eyebrow}>{activeEvent?.name ?? 'Event'}</Text>
        <Text style={styles.h2}>Relevant people</Text>
        <Text style={styles.sub}>{RELEVANCE_EXPLANATION}</Text>
        <Text style={styles.sub}>Names after both accept.</Text>
      </View>

      {loading && <MatchingProgress previousCount={shown.length} />}
      {matches === null && !loading && !error && <Text style={styles.sub}>No completed search yet. Return to Go Live to start matching.</Text>}
      {error && <View><Text style={[styles.sub, { color: colors.danger }]} accessibilityRole="alert">{error}</Text><Button track="retry_live_matches" label="Try matching again" variant="secondary" loading={loading} onPress={load} /></View>}
      {matches !== null && matches.length > 0 && shown.length === 0 && (
        <Card>
          <Text style={styles.sub}>You've passed on everyone for now. More relevant people appear when someone new goes live.</Text>
        </Card>
      )}

      {shown.map((card) => (
        <Card key={card.match.member_id}>
          <MatchSummary card={card} />
          <View style={styles.actions}>
            <Button track="match_commit"
              label={committedIds.includes(card.match.member_id) ? 'Commit sent' : 'Commit'}
              variant="charcoal"
              small
              style={styles.flex}
              onPress={() => navigation.navigate('Commit', { memberId: card.match.member_id })}
            />
            <Button track="pass" label="Pass" variant="secondary" small style={styles.flex} onPress={() => pass(card.match.member_id)} />
          </View>
          <ReportMemberLink track="report" onPress={() => setReporting(card)} />
        </Card>
      ))}

      {shown.length > 0 && <Text style={styles.footer}>Passing is silent. They're never told.</Text>}

      <ReportMemberSheet
        visible={reporting !== null}
        onClose={() => setReporting(null)}
        target={{ memberId: reporting?.match.member_id ?? '' }}
        who={reporting?.profile?.headline}
      />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    eyebrow: { fontFamily: fonts.monoBold, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: colors.muted, fontWeight: semibold },
    h2: { fontFamily: fonts.headingExtraBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text, marginTop: 4 },
    h3: { fontFamily: fonts.headingBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    sub: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, marginTop: 2 },
    reason: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.text, marginTop: 10 },
    score: { maxWidth: '100%' },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
    actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
    footer: { fontSize: 11, color: colors.muted, textAlign: 'center' },
  });
