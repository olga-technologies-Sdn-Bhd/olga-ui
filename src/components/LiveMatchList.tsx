import { relevanceLabel } from '../utils/relevance';
import { Check, ChevronRight } from 'lucide-react-native';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { MatchCard } from '../api/matching';
import { ThemeColors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { fonts, semibold } from '../theme/typography';
import { Pressable } from './Pressable';
import { Silhouette } from './Silhouette';

// "Head of Talent, regional bank / AI skills for 3,000 staff / 92% fit" with
// a Commit button (prototype). Names stay hidden until both accept.
const sentence = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, ' ') : '');

export function MatchRow({ card, sent, onCommit, onOpen }: { card: MatchCard; sent: boolean; onCommit: () => void; onOpen: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { match, profile } = card;
  const relevance = relevanceLabel(match.score);
  const headline = profile?.headline || 'Attendee';
  const sub = sentence(profile?.role_category);
  return (
    <View style={styles.row}>
    <Pressable
      track="live_match_row"
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${headline}, ${relevance}. ${match.reason_text || 'Open profile for details.'}`}
      accessibilityHint="Opens the relevance reason and profile"
      style={({ pressed }) => [styles.details, pressed && styles.pressed]}
    >
      <Silhouette size="sm" />
      <View style={styles.text}>
        <Text style={styles.headline}>{headline}</Text>
        <Text style={styles.sub}>
          <Text style={styles.fit}>{relevance}</Text>
          {sub ? ` · ${sub}` : ''}
        </Text>
        {!!match.reason_text && <Text style={styles.sub}>{match.reason_text}</Text>}
      </View>
    </Pressable>
      <Pressable
        track={sent ? 'live_match_sent' : 'live_match_commit'}
        onPress={onCommit}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={sent ? 'Commit sent' : `Commit to ${headline}`}
        style={({ pressed }) => [styles.commit, sent && styles.commitSent, pressed && styles.pressed]}
      >
        {sent && <Check size={14} color={colors.text} strokeWidth={2.6} />}
        <Text style={[styles.commitText, sent && styles.commitTextSent]}>{sent ? 'Sent' : 'Commit'}</Text>
      </Pressable>
    </View>
  );
}

export function LiveMatchList({
  cards,
  committedIds,
  onCommit,
  onOpen,
  onPerson,
  max = 4,
}: {
  cards: MatchCard[];
  committedIds: string[];
  onCommit: (memberId: string) => void;
  onOpen: () => void;
  // A row opens that person; without it, the full list.
  onPerson?: (card: MatchCard) => void;
  max?: number;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const shown = cards.slice(0, max);
  return (
    <View style={styles.sheet}>
      <View style={styles.titleRow}>
        <Text style={styles.title} accessibilityRole="header">
          People relevant to your intent
        </Text>
        <Text style={styles.titleNote}>Names after both accept</Text>
      </View>
      {shown.map((card, i) => (
        <View key={card.match.member_id} style={i > 0 && styles.divider}>
          <MatchRow card={card} sent={committedIds.includes(card.match.member_id)} onCommit={() => onCommit(card.match.member_id)} onOpen={() => (onPerson ? onPerson(card) : onOpen())} />
        </View>
      ))}
      {cards.length > shown.length && (
        <Pressable track="live_match_all" onPress={onOpen} accessibilityRole="button" style={({ pressed }) => [styles.all, pressed && styles.pressed]}>
          <Text style={styles.allText}>See all {cards.length}</Text>
          <ChevronRight size={16} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // A flat list, X-style: no card, no shadow.
    sheet: { marginTop: 2 },
    titleRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 2 },
    title: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
    titleNote: { fontSize: 13, color: colors.muted },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    pressed: { opacity: 0.6 },
    details: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    text: { flex: 1, minWidth: 0, gap: 3 },
    headline: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text, lineHeight: 22 },
    sub: { fontSize: 14, color: colors.muted },
    fit: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
    commit: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, flexShrink: 1, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.ink },
    commitSent: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.outline, paddingHorizontal: 12 },
    commitText: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.onInk },
    commitTextSent: { color: colors.text },
    all: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    allText: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
  });
