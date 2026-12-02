import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SciContact } from '../../api/types';
import { bandLabel, displayScore, humanize, lifecycleLabel } from '../../sci/score';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold } from '../../theme/typography';
import { Avatar } from '../Avatar';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Pill } from '../Pill';
import { SciScoreDial } from './SciScoreDial';

export function updatedOn(iso: string | null | undefined): string {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// One person in an SCI list: who they are, where the relationship stands,
// and their score as a small dial in their band's colour.
export function SciPersonRow({ c, muted, onPress }: { c: SciContact; muted?: boolean; onPress: (c: SciContact) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const score = displayScore(c.score);
  const b = bandLabel(c.band);
  const when = updatedOn(c.score_calculated_at);
  const life = lifecycleLabel(c.lifecycle_state);
  const detail = [life, c.is_estimated && life !== 'Estimated' ? 'Estimated' : null, muted && c.freeze_reason ? humanize(c.freeze_reason) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={() => onPress(c)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${c.label}. ${detail}. ${score === null ? 'No score yet' : `Score ${score}`}${b ? `, ${b}` : ''}.`}
      accessibilityHint="Opens their details"
    >
      <Avatar initials={initialsOf(c.label)} size="md" memberId={c.contact_member_id ?? undefined} />
      <View style={styles.text}>
        <Text style={[styles.name, muted && styles.muted]} numberOfLines={1}>
          {c.label}
        </Text>
        <Text style={styles.sub} numberOfLines={1}>
          {detail}
          {when ? ` · ${when}` : ''}
        </Text>
      </View>
      <SciScoreDial score={score} band={c.band} estimated={c.is_estimated} size={40} />
    </Pressable>
  );
}

// A list of rows with hairlines between them.
export function SciPeopleList({ people, muted, onPress }: { people: SciContact[]; muted?: boolean; onPress: (c: SciContact) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <>
      {people.map((c, i) => (
        <View key={c.link_id}>
          {i > 0 && <View style={styles.rule} />}
          <SciPersonRow c={c} muted={muted} onPress={onPress} />
        </View>
      ))}
    </>
  );
}

// The person's score, band and where things stand, in a bottom sheet.
export function SciPersonSheet({ person, onClose, onInvite }: { person: SciContact | null; onClose: () => void; onInvite: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const c = person;
  const score = c ? displayScore(c.score) : null;
  const b = c ? bandLabel(c.band) : null;
  return (
    <BottomSheet visible={!!c} onClose={onClose} title={c?.label}>
      {c && (
        <View style={styles.sheet}>
          <View style={styles.sheetTop}>
            <SciScoreDial score={score} band={c.band} estimated={c.is_estimated} size={76} />
            <View style={styles.text}>
              <Text style={styles.fit}>{score === null ? 'No score yet' : `${score}% fit`}</Text>
              <Text style={styles.sub}>{[b, lifecycleLabel(c.lifecycle_state)].filter(Boolean).join(' · ')}</Text>
            </View>
          </View>
          {c.counts_in_sci && <Pill label="Counts in your index" tone="positive" />}
          {c.is_estimated && <Text style={styles.body}>An estimate from what you know about them. It firms up once they join Ol-ga.</Text>}
          {!!updatedOn(c.score_calculated_at) && <Text style={styles.sub}>Updated {updatedOn(c.score_calculated_at)}</Text>}
          {c.lifecycle_state === 'ESTIMATED' && <Button label="Invite to Ol-ga" onPress={onInvite} />}
        </View>
      )}
    </BottomSheet>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 60 },
    pressed: { opacity: 0.6 },
    text: { flex: 1, gap: 2 },
    name: { fontSize: 15, fontWeight: semibold, color: colors.text },
    muted: { color: colors.muted },
    sub: { fontSize: 12, color: colors.muted },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
    body: { fontSize: 13, lineHeight: 19, color: colors.text },
    sheet: { gap: 12, paddingBottom: 8 },
    sheetTop: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    fit: { fontSize: 24, fontWeight: semibold, color: colors.text, letterSpacing: -0.4 },
  });
