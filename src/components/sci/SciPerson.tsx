import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SciContact } from '../../api/types';
import { bandLabel, displayScore, humanize, lifecycleLabel, interactionLabel } from '../../sci/score';
import { sciColors } from '../../sci/palette';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold } from '../../theme/typography';
import { Avatar } from '../Avatar';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Pill } from '../Pill';
import { PressScale } from './PressScale';
import { SciScoreDial } from './SciScoreDial';

export function updatedOn(iso: string | null | undefined): string {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// One person in an SCI list: who they are, where the relationship stands,
// and their score as a small dial in their band's colour.
export function SciPersonRow({ c, muted, compact, onPress }: { c: SciContact; muted?: boolean; compact?: boolean; onPress: (c: SciContact) => void }) {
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
    <PressScale track="sci_person"
      onPress={() => onPress(c)}
      scaleTo={0.98}
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel={`${c.label}. ${detail}. ${score === null ? 'No score yet' : `Score ${score}`}${b ? `, ${b}` : ''}.`}
      accessibilityHint="Opens their details"
    >
      <Avatar initials={initialsOf(c.label)} size="md" memberId={c.contact_member_id ?? undefined} />
      <View style={styles.text}>
        <Text style={[styles.name, muted && styles.muted]}>
          {c.label}
        </Text>
        <Text style={styles.sub}>
          {detail}
          {when ? ` · ${when}` : ''}
        </Text>
        {!!c.last_interaction && <Text style={styles.sub} numberOfLines={1}>{interactionLabel(c.last_interaction)}</Text>}
      </View>
      {compact ? (
        <View style={styles.compactScore}>
          <Text style={styles.name}>{score === null ? '–' : `${score}%`}</Text>
          {!!(b || life) && <Text style={styles.sub}>{c.is_estimated ? 'Estimated' : b || life}</Text>}
        </View>
      ) : <SciScoreDial score={score} band={c.band} estimated={c.is_estimated} size={36} />}
    </PressScale>
  );
}

// A list of rows with hairlines between them.
export function SciPeopleList({ people, muted, compact, onPress }: { people: SciContact[]; muted?: boolean; compact?: boolean; onPress: (c: SciContact) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <>
      {people.map((c, i) => (
        <View key={c.link_id}>
          {i > 0 && <View style={styles.rule} />}
          <SciPersonRow c={c} muted={muted} compact={compact} onPress={onPress} />
        </View>
      ))}
    </>
  );
}

// What the band means, in a sentence (bands are the server's).
const BAND_MEANING: Record<string, string> = {
  NETWORK: 'A match score of 30% or higher. This person counts toward your SCI™ once you’re connected.',
  WAITLIST: 'A match score of 10–29%. The score can change when either person updates what they offer or need.',
  REPOSITORY: 'A match score below 10%, or no score yet.',
};

// The next step, from where the relationship stands.
const NEXT_STEP: Record<string, string> = {
  ESTIMATED: 'Ol-ga estimated this score from the contact details available to you.',
  INVITED: 'This contact has an invitation. They haven’t joined through it yet.',
  JOINED: 'On Ol-ga. Send a connection request from an event or Go Live.',
  REQUEST_PENDING: 'Connection request sent. Waiting for them to accept.',
  CONNECTED: 'Connected.',
};

// A 0-100 scale with the three bands and a marker at the person's score.
function FitScale({ score, colors }: { score: number | null; colors: ThemeColors }) {
  const p = sciColors(colors);
  const styles = scaleStyles;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.track}>
        <View style={[styles.seg, { flex: 10, backgroundColor: p.repository }]} />
        <View style={[styles.seg, { flex: 20, backgroundColor: p.waitlist }]} />
        <View style={[styles.seg, { flex: 70, backgroundColor: p.network }]} />
        {score !== null && <View style={[styles.marker, { left: `${Math.max(0, Math.min(100, score))}%`, borderColor: colors.surface, backgroundColor: colors.text }]} />}
      </View>
      <View style={styles.labels}>
        <Text style={[styles.label, { color: colors.muted, flex: 10 }]}>0</Text>
        <Text style={[styles.label, { color: colors.muted, flex: 20 }]}>10</Text>
        <Text style={[styles.label, { color: colors.muted, flex: 60 }]}>30</Text>
        <Text style={[styles.label, styles.end, { color: colors.muted, flex: 10 }]}>100</Text>
      </View>
    </View>
  );
}

const scaleStyles = StyleSheet.create({
  track: { flexDirection: 'row', height: 8, gap: 2, marginTop: 4 },
  seg: { height: '100%', borderRadius: 4, opacity: 0.85 },
  marker: { position: 'absolute', top: -5, width: 18, height: 18, marginLeft: -9, borderRadius: 9, borderWidth: 3 },
  labels: { flexDirection: 'row', marginTop: 6 },
  label: { fontSize: 11, fontVariant: ['tabular-nums'] },
  end: { textAlign: 'right' },
});

// The person's score, band and where things stand, in a bottom sheet.
export function SciPersonSheet({
  person,
  onClose,
  onInvite,
  inviteState,
}: {
  person: SciContact | null;
  onClose: () => void;
  onInvite: () => void;
  inviteState?: 'sending' | 'sent';
}) {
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
            <SciScoreDial score={score} band={c.band} estimated={c.is_estimated} size={64} />
            <View style={styles.text}>
              <Text style={styles.fit}>{score === null ? 'No score yet' : `${score}% relevance`}</Text>
              <Text style={styles.sub}>{[b, lifecycleLabel(c.lifecycle_state)].filter(Boolean).join(' · ')}</Text>
            </View>
          </View>
          <FitScale score={score} colors={colors} />
          {c.counts_in_sci && <Pill label="Counts in your index" tone="positive" />}
          {!!BAND_MEANING[c.band] && <Text style={styles.body}>{BAND_MEANING[c.band]}</Text>}
          {!!NEXT_STEP[c.lifecycle_state] && !c.counts_in_sci && (
            <View style={styles.next}>
              <Text style={styles.nextLabel}>Next</Text>
              <Text style={styles.nextText}>{NEXT_STEP[c.lifecycle_state]}</Text>
            </View>
          )}
          {!!updatedOn(c.score_calculated_at) && (
            <Text style={styles.sub}>
              {c.is_estimated ? 'Estimated' : 'Scored'} {updatedOn(c.score_calculated_at)}
            </Text>
          )}
          {c.can_invite && c.lifecycle_state === 'ESTIMATED' &&
            (inviteState === 'sent' ? (
              <Pill label="Invitation sent" tone="positive" />
            ) : (
              <Button track="invite_to_ol_ga" label="Invite to Ol-ga" onPress={onInvite} loading={inviteState === 'sending'} />
            ))}
        </View>
      )}
    </BottomSheet>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, minHeight: 54 },
    compactScore: { alignItems: 'flex-end' },
    text: { flex: 1, gap: 2 },
    name: { fontSize: 14, fontWeight: semibold, color: colors.text },
    muted: { color: colors.muted },
    sub: { fontSize: 11, color: colors.muted },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
    body: { fontSize: 12, lineHeight: 18, color: colors.text },
    sheet: { gap: 12, paddingBottom: 8 },
    sheetTop: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    next: { flexDirection: 'row', gap: 10, padding: 12, borderRadius: 12, backgroundColor: colors.surface2 },
    nextLabel: { fontSize: 11, fontWeight: semibold, color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.8, paddingTop: 1 },
    nextText: { flex: 1, fontSize: 12, lineHeight: 18, color: colors.text },
    fit: { fontSize: 20, fontWeight: semibold, color: colors.text, letterSpacing: -0.3 },
  });
