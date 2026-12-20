import { Check, ChevronRight, Radio, ScanLine, Ticket } from 'lucide-react-native';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Pressable } from '../Pressable';

// How an Ol-ga event works, in the member's own progress: register, check in
// at the venue, Go Live. The page's buttons still do the work; this says
// where the member is and what comes next. Shown on the event page, with a
// one-time "How it works" sheet the first time a member opens an event.

export type StepState = 'done' | 'now' | 'later';
export type JourneyStep = { key: 'register' | 'check_in' | 'go_live'; title: string; detail: string; state: StepState; onPress?: () => void };

const ICONS = { register: Ticket, check_in: ScanLine, go_live: Radio };

export function EventJourney({ steps, onHowItWorks }: { steps: JourneyStep[]; onHowItWorks: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const done = steps.filter((s) => s.state === 'done').length;
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          Your event · {done} of {steps.length} done
        </Text>
        <Pressable track="event_guide_open" onPress={onHowItWorks} hitSlop={10} accessibilityRole="button">
          <Text style={styles.link}>How it works</Text>
        </Pressable>
      </View>
      {steps.map((step, i) => {
        const Icon = ICONS[step.key];
        const tappable = step.state === 'now' && !!step.onPress;
        return (
          <Pressable
            key={step.key}
            track={`event_step_${step.key}`}
            disabled={!tappable}
            onPress={step.onPress}
            accessibilityRole={tappable ? 'button' : undefined}
            accessibilityLabel={`Step ${i + 1}, ${step.title}${step.state === 'done' ? ', done' : ''}. ${step.detail}`}
            style={({ pressed }) => [styles.row, pressed && tappable && styles.pressed]}
          >
            <View style={styles.rail}>
              <View style={[styles.dot, step.state === 'done' && styles.dotDone, step.state === 'now' && styles.dotNow]}>
                {step.state === 'done' ? (
                  <Check size={14} color={colors.onInk} strokeWidth={3} />
                ) : (
                  <Icon size={14} color={step.state === 'now' ? colors.onInk : colors.muted} strokeWidth={2.2} />
                )}
              </View>
              {i < steps.length - 1 && <View style={[styles.line, step.state === 'done' && styles.lineDone]} />}
            </View>
            <View style={styles.text}>
              <Text style={[styles.stepTitle, step.state === 'later' && styles.later]}>{step.title}</Text>
              <Text style={styles.detail}>{step.detail}</Text>
            </View>
            {tappable && <ChevronRight size={18} color={colors.muted} style={styles.chev} />}
          </Pressable>
        );
      })}
    </View>
  );
}

const GUIDE = [
  { key: 'register' as const, title: 'Register', body: 'Save your seat. Add what you’re looking for, so Ol-ga knows who to match you with.' },
  {
    key: 'check_in' as const,
    title: 'Check in at the door',
    body: 'Scan the Ol-ga QR at the entrance with your phone’s camera, or the scan button in Events. Not registered yet? You can register and check in in one step.',
  },
  { key: 'go_live' as const, title: 'Go Live', body: 'Hold Go Live. Ol-ga shows who in the room fits your goals. Send a Commit to meet; names appear once you both agree.' },
];

export function EventGuideSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <BottomSheet visible={visible} onClose={onClose} title="How Ol-ga events work" subtitle="Three steps to meet the right people in the room.">
      <View style={styles.guide}>
        {GUIDE.map((g, i) => {
          const Icon = ICONS[g.key];
          return (
            <View key={g.key} style={styles.guideRow}>
              <View style={styles.guideIcon}>
                <Icon size={20} color={colors.onInk} strokeWidth={2} />
              </View>
              <View style={styles.text}>
                <Text style={styles.guideTitle}>
                  {i + 1}. {g.title}
                </Text>
                <Text style={styles.guideBody}>{g.body}</Text>
              </View>
            </View>
          );
        })}
        <Text style={styles.after}>The morning after, confirm who you met. Meetings you both confirm grow your Social Capital Index.</Text>
        <Button track="event_guide_done" label="Got it" onPress={onClose} />
      </View>
    </BottomSheet>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { borderRadius: 16, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    title: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    link: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
    row: { flexDirection: 'row', gap: 12 },
    pressed: { opacity: 0.6 },
    rail: { alignItems: 'center', width: 26 },
    dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2 },
    dotDone: { backgroundColor: colors.positive },
    dotNow: { backgroundColor: colors.ink },
    line: { flex: 1, width: 2, minHeight: 10, backgroundColor: colors.line, marginVertical: 2 },
    lineDone: { backgroundColor: colors.positive },
    text: { flex: 1, paddingBottom: 12, gap: 1 },
    stepTitle: { fontFamily: fonts.bodyBold, fontSize: 14.5, fontWeight: semibold, color: colors.text, lineHeight: 26 },
    later: { color: colors.muted },
    detail: { fontSize: 13, lineHeight: 18, color: colors.muted },
    chev: { marginTop: 4 },
    guide: { gap: 16, paddingTop: 4 },
    guideRow: { flexDirection: 'row', gap: 14 },
    guideIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
    guideTitle: { fontFamily: fonts.bodyBold, fontSize: 15.5, fontWeight: semibold, color: colors.text },
    guideBody: { fontSize: 13.5, lineHeight: 19, color: colors.muted, marginTop: 2 },
    after: { fontSize: 13, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  });
