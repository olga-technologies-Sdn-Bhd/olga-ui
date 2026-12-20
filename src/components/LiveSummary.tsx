import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../api/core';
import type { EventSummary, Meeting, OutgoingCommit } from '../api/types';
import type { EndedSession } from '../context/LiveContext';
import { navigationRef } from '../navigation/navigationRef';
import { initialsOf } from '../sci/visual';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { fonts, semibold } from '../theme/typography';
import { WHEN_LABELS } from '../utils/commitText';
import { Avatar } from './Avatar';
import { Button } from './Button';
import { DateBlock } from './DateBlock';
import { Pressable } from './Pressable';
import { Silhouette } from './Silhouette';

// A little slack for clocks: Commits made just before the phone saw the start.
const CLOCK_SLACK_MS = 60 * 1000;

function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`;
}

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');

// "Live session ended" (prototype): what the session produced, the people met
// and the member's next event. Commits and meetings come from Core.
export function LiveSummary({ ended, onDone }: { ended: EndedSession; onDone: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [sent, setSent] = useState<OutgoingCommit[] | null>(null);
  const [met, setMet] = useState<Meeting[]>([]);
  const [next, setNext] = useState<EventSummary | null>(null);
  // Commits sent or Accepted, opened to show who.
  const [open, setOpen] = useState<'sent' | 'accepted' | null>(null);

  useEffect(() => {
    let live = true;
    const from = ended.startedAt ? ended.startedAt - CLOCK_SLACK_MS : 0;
    coreApi
      .getOutgoingCommits()
      .then((all) => live && setSent((Array.isArray(all) ? all : []).filter((c) => c.context_id === ended.eventId && new Date(c.created_at).getTime() >= from)))
      .catch(() => live && setSent([]));
    coreApi
      .getMeetings()
      // Meetings from this event that were active during the session.
      .then((page) => live && setMet((page?.items ?? []).filter((m) => m.plan?.event_id === ended.eventId && new Date(m.last_activity_at).getTime() >= from)))
      .catch(() => {});
    coreApi
      .getEvents()
      .then(({ value }) => {
        const now = Date.now();
        const upcoming = value
          .filter((e) => e.is_registered && e.event_id !== ended.eventId && new Date(e.starts_at).getTime() > now)
          .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
        if (live) setNext(upcoming[0] ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ended]);

  const acceptedList = sent?.filter((c) => c.status === 'ACCEPTED') ?? [];
  const accepted = acceptedList.length;
  const stats = [
    { key: 'sent' as const, n: sent?.length ?? 0, label: sent?.length === 1 ? 'Commit sent' : 'Commits sent' },
    { key: 'accepted' as const, n: accepted, label: 'Accepted' },
    { key: null, n: met.length, label: met.length === 1 ? 'Meeting planned' : 'Meetings planned' },
  ];
  const listed = open === 'sent' ? sent ?? [] : open === 'accepted' ? acceptedList : [];
  const subtitle = [ended.eventName, ended.startedAt ? duration(ended.endedAt - ended.startedAt) : null].filter(Boolean).join(' · ');

  const openChat = (m: Meeting) =>
    navigationRef.isReady() && navigationRef.navigate('ChatTab', { screen: 'Conversation', params: { conversationId: m.conversation_id }, initial: false });
  const openSent = (c: OutgoingCommit) =>
    c.conversation_id && navigationRef.isReady() && navigationRef.navigate('ChatTab', { screen: 'Conversation', params: { conversationId: c.conversation_id }, initial: false });
  const openEvent = (e: EventSummary) =>
    navigationRef.isReady() && navigationRef.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: e.event_id }, initial: false });

  return (
    <View style={styles.box}>
      <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.dot} />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        Live session ended
      </Text>
      {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}

      <View style={styles.stats}>
        {stats.map((s) => {
          // Sent and Accepted open the list of who; meetings are listed below anyway.
          const key = s.key;
          const can = !!key && s.n > 0;
          const on = can && open === key;
          const Chevron = on ? ChevronUp : ChevronDown;
          return (
            <Pressable
              track={key ? `live_summary_${key}` : null}
              key={s.label}
              disabled={!can}
              onPress={() => key && setOpen(on ? null : key)}
              accessibilityRole={can ? 'button' : undefined}
              accessibilityState={can ? { expanded: on } : undefined}
              accessibilityLabel={`${s.n} ${s.label}`}
              style={({ pressed }) => [styles.stat, on && styles.statOn, pressed && styles.pressed]}
            >
              <Text style={styles.statN}>{sent ? s.n : '–'}</Text>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>{s.label}</Text>
                {can && <Chevron size={12} color={colors.muted} strokeWidth={2.4} />}
              </View>
            </Pressable>
          );
        })}
      </View>

      {listed.map((c) => {
        const ok = c.status === 'ACCEPTED';
        // The name appears only once they accept.
        const name = ok && c.recipient.display_name ? c.recipient.display_name : null;
        const status = ok ? 'Accepted · open chat' : c.status === 'EXPIRED' ? 'Expired' : 'Waiting for their answer';
        return (
          <Pressable
            track="live_summary_commit"
            key={c.request_id}
            disabled={!ok || !c.conversation_id}
            onPress={() => openSent(c)}
            accessibilityRole={ok && c.conversation_id ? 'button' : undefined}
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          >
            {name ? <Avatar initials={initialsOf(name)} size="md" /> : <Silhouette />}
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>{name ?? (c.recipient.headline || 'Attendee')}</Text>
              <Text style={[styles.cardSub, ok && styles.cardOk]}>{[name ? c.recipient.headline : null, status].filter(Boolean).join(' · ')}</Text>
            </View>
            {ok && !!c.conversation_id && <ChevronRight size={18} color={colors.muted} />}
          </Pressable>
        );
      })}

      {met.map((m) => {
        const name = m.display_name || 'Your match';
        const doing = m.plan ? `meeting ${(WHEN_LABELS[m.plan.when] ?? '').toLowerCase()}`.trim() : 'chatting';
        return (
          <Pressable track="live_summary_person" key={m.conversation_id} onPress={() => openChat(m)} accessibilityRole="button" style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
            <Avatar initials={initialsOf(name)} memberId={m.member_id} size="md" />
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>{name}</Text>
              <Text style={styles.cardSub}>{[m.headline, doing].filter(Boolean).join(' · ')}</Text>
            </View>
            <ChevronRight size={18} color={colors.muted} />
          </Pressable>
        );
      })}

      {next && (
        <Pressable track="live_summary_next_event" onPress={() => openEvent(next)} accessibilityRole="button" style={({ pressed }) => [styles.card, styles.nextCard, pressed && styles.pressed]}>
          <DateBlock iso={next.starts_at} size="sm" />
          <View style={styles.cardText}>
            <Text style={styles.cardTitle}>{next.venue ? `Back at ${next.venue} on ${dayLabel(next.starts_at)}` : `Next on ${dayLabel(next.starts_at)}`}</Text>
            <Text style={styles.cardSub}>{next.name} · seat reserved</Text>
          </View>
        </Pressable>
      )}

      <Button track="live_summary_done" label="Done" variant="secondary" onPress={onDone} style={styles.done} />
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    box: { alignItems: 'stretch', paddingTop: 20 },
    mark: { alignSelf: 'center', width: 84, height: 84, borderRadius: 42, borderWidth: 5, borderColor: colors.text, alignItems: 'center', justifyContent: 'center' },
    // The prototype's blue, whatever accent the member picked.
    dot: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#1D9BF0' },
    title: { fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, textAlign: 'center', marginTop: 22, letterSpacing: -0.3 },
    subtitle: { fontSize: 14, color: colors.muted, textAlign: 'center', marginTop: 4 },
    stats: { flexDirection: 'row', gap: 8, marginTop: 20, marginBottom: 12 },
    stat: { flex: 1, backgroundColor: colors.accentFill, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1.5, borderColor: 'transparent' },
    statN: { fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, fontVariant: ['tabular-nums'] },
    statLabel: { fontSize: 12, color: colors.muted, textAlign: 'center' },
    statRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 1 },
    statOn: { borderWidth: 1.5, borderColor: colors.text },
    cardOk: { color: colors.positive },
    card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.line, marginBottom: 8 },
    nextCard: { backgroundColor: colors.accentFill, borderColor: colors.accentFill },
    pressed: { opacity: 0.6 },
    cardText: { flex: 1, gap: 1 },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    cardSub: { fontSize: 13, lineHeight: 18, color: colors.muted },
    done: { marginTop: 12 },
  });
