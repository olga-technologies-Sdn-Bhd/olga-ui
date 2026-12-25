import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { SciSummary } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { MeetingRating, usePrefs } from '../../context/PrefsContext';
import { HomeStackParamList } from '../../navigation/types';
import { initialsOf } from '../../sci/visual';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'MeetingOutcome'>;

const CHOICES: { key: MeetingRating; title: string; sub: string }[] = [
  { key: 'strong', title: 'Strong fit, next steps agreed', sub: 'A pilot or deal is moving' },
  { key: 'useful', title: 'Useful, no next step yet', sub: 'Worth staying in touch' },
  { key: 'not_fit', title: 'Not a fit', sub: 'Ol-ga will learn from this' },
];

const NOTE_MAX = 500;

// After "Yes, we met": how it went and a private note, then Core records the
// meeting. It counts in the SCI once both members confirm. The rating and
// note stay on this device until Core can keep them.
export function MeetingOutcomeScreen({ navigation, route }: Props) {
  const { memberId, name, occurredAt, commitId, decision = 'CONFIRM' } = route.params;
  const first = name.split(' ')[0] || name;
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { saveMeeting, saveMeetingNote } = usePrefs();
  const [rating, setRating] = useState<MeetingRating | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ verified: boolean; counted: boolean } | null>(null);
  const [sci, setSci] = useState<SciSummary | null>(null);
  // One outcome ID per visit, so a retry never records the meeting twice.
  const outcomeId = useRef(newIdempotencyKey()).current;
  const pop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!done) return;
    Animated.spring(pop, { toValue: 1, damping: 12, stiffness: 160, useNativeDriver: true }).start();
    coreApi.getSciSummary().then(setSci).catch(() => undefined);
  }, [done, pop]);

  const save = async () => {
    if ((!commitId && !rating) || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (commitId) {
        const result = decision === 'CONFIRM' && rating ? ({ strong: 'STRONG_FIT', useful: 'USEFUL', not_fit: 'NOT_A_FIT' } as const)[rating] : undefined;
        const saved = await coreApi.respondToMeeting(commitId, decision, result, { idempotencyKey: outcomeId });
        const verified = saved.status === 'VERIFIED';
        if (decision === 'CONFIRM') {
          saveMeeting(memberId, { ...(rating ? { rating } : {}), note: note.trim() || undefined, outcomeId: saved.outcome_id ?? undefined, verified }, saved.interaction_id);
        } else if (note.trim()) {
          saveMeetingNote(saved.interaction_id, note.trim());
        }
        setDone({ verified, counted: saved.status === 'PENDING' || verified });
        return;
      }
      if (!rating) return;
      const outcome = await coreApi.createRelationshipOutcome(
        { outcome_id: outcomeId, contact_member_id: memberId, outcome_type: 'MEETING', occurred_at: occurredAt ?? new Date().toISOString() },
        { idempotencyKey: outcomeId },
      );
      const verified = Boolean(outcome.verified_at);
      saveMeeting(memberId, { rating, note: note.trim() || undefined, outcomeId: outcome.outcome_id, verified });
      setDone({ verified, counted: true });
    } catch (e) {
      if (!commitId && e instanceof ApiError && e.code === 'RELATIONSHIP_OUTCOME_NOT_ALLOWED') {
        // Core counts meetings only with people already in the SCI network;
        // keep the answer here so the member isn't asked again.
        saveMeeting(memberId, { rating: rating ?? undefined, note: note.trim() || undefined });
        setDone({ verified: false, counted: false });
      } else {
        setError("Couldn't save this. Check your connection and try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
    return (
      <Screen scroll={false} contentStyle={styles.doneWrap}>
        <View style={styles.flex} />
        <Animated.View style={[styles.doneHead, { opacity: pop, transform: [{ scale }] }]}>
          <View>
            <Avatar memberId={memberId} initials={initialsOf(name)} size="xl" />
            <View style={styles.badge}>
              <Check size={16} color={colors.onLive} strokeWidth={3} />
            </View>
          </View>
          <Text style={styles.doneTitle} accessibilityRole="header">
            {decision === 'DENY' ? 'Meeting did not happen' : done.verified ? 'Meeting verified' : 'Meeting saved'}
          </Text>
          <Text style={styles.doneSub}>
            {decision === 'DENY' ? 'Your response is saved.' : done.verified
              ? 'Your meeting is confirmed by both members.'
              : done.counted
              ? `It counts in your SCI™ once ${first} confirms too.`
              : commitId ? 'Your response is saved. This meeting has not been mutually confirmed.' : `Ol-ga will remember this. It counts in your SCI™ once ${first} is in your network.`}
          </Text>
        </Animated.View>
        {sci && done.verified && (
          <Animated.View style={[styles.sciCard, { opacity: pop }]}>
            <Text style={styles.sciLabel}>Social Capital Index™</Text>
            <Text style={styles.sciCount}>{sci.sci_count} of your 150</Text>
            <Text style={styles.sciSub}>Future matches now learn from this meeting.</Text>
          </Animated.View>
        )}
        <View style={styles.flex} />
        <Button track="meeting_outcome_done" label="Done" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  const noteField = (
    <>
      <Text style={styles.noteLabel}>Private note, only you see this</Text>
      <TextInput
        value={note}
        onChangeText={setNote}
        maxLength={NOTE_MAX}
        multiline
        placeholder={`What would you like to remember about ${first}?`}
        placeholderTextColor={colors.muted}
        style={styles.note}
        accessibilityLabel="Private note, only you see this"
      />
    </>
  );

  if (decision === 'DENY') return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Meeting response" chevron />
      <Text style={styles.title}>You didn't meet {first}?</Text>
      {noteField}
      {error && <Text style={styles.error}>{error}</Text>}
      <Button track="meeting_outcome_save" label="Confirm no meeting" onPress={save} loading={saving} />
    </Screen>
  );

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Update Ol-ga" chevron />
      <Text style={styles.title} accessibilityRole="header">How did it go with {first}?</Text>
      <View style={styles.choices} accessibilityRole="radiogroup">
        {CHOICES.map((c) => {
          const on = rating === c.key;
          return (
            <Pressable
              track="meeting_outcome_pick"
              key={c.key}
              onPress={() => setRating(c.key)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              style={[styles.choice, on && styles.choiceOn]}
            >
              <Text style={styles.choiceTitle}>{c.title}</Text>
              <Text style={styles.choiceSub}>{c.sub}</Text>
            </Pressable>
          );
        })}
      </View>
      {noteField}
      {error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
      <Button
        track="meeting_outcome_save"
        label="Save to my SCI™"
        onPress={save}
        loading={saving}
        disabled={!commitId && !rating}
        style={styles.save}
      />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    title: { fontFamily: fonts.headingBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text, marginTop: 8, marginBottom: 16 },
    choices: { gap: 10 },
    choice: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.surface },
    choiceOn: { borderColor: colors.accent, backgroundColor: colors.accentWash },
    choiceTitle: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    choiceSub: { fontSize: typeSize.supporting, color: colors.muted, marginTop: 2 },
    noteLabel: { fontFamily: fonts.bodyBold, fontSize: typeSize.supporting, fontWeight: semibold, color: colors.text, marginTop: 18, marginBottom: 8 },
    note: {
      minHeight: 88,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radius.md,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 12,
      fontSize: 15,
      color: colors.text,
      textAlignVertical: 'top',
    },
    error: { fontSize: typeSize.supporting, color: colors.danger, marginTop: 12 },
    save: { marginTop: 16 },
    doneWrap: { flex: 1 },
    doneHead: { alignItems: 'center' },
    badge: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.liveFill,
      borderWidth: 3,
      borderColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    doneTitle: { fontFamily: fonts.headingBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text, marginTop: 18 },
    doneSub: { fontSize: 15, color: colors.muted, marginTop: 6, textAlign: 'center', paddingHorizontal: 24 },
    sciCard: { marginTop: 24, borderRadius: radius.lg, padding: 18, backgroundColor: colors.cardFrom },
    sciLabel: { fontSize: typeSize.supporting, color: colors.onCharcoal, opacity: 0.75 },
    sciCount: { fontFamily: fonts.headingBold, fontSize: 24, fontWeight: semibold, color: colors.onCharcoal, marginTop: 4 },
    sciSub: { fontSize: typeSize.supporting, color: colors.onCharcoal, opacity: 0.75, marginTop: 4 },
  });
