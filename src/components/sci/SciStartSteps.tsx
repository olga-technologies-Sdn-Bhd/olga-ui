import { features } from '../../config/features';
import { Check, ChevronRight } from 'lucide-react-native';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold } from '../../theme/typography';
import { PressScale } from './PressScale';

type Step = { title: string; body: string; done: boolean; action?: { label: string; onPress: () => void } };

type Props = {
  hasBusiness: boolean;
  hasPeople: boolean;
  scored: boolean;
  onBusiness: () => void;
  onInvite: () => void;
};

// The three steps to a first index, with the member's real progress: done
// steps are ticked, the next one carries its button, later ones wait.
export function SciStartSteps({ hasBusiness, hasPeople, scored, onBusiness, onInvite }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const steps: Step[] = [
    ...(features.sciBusiness ? [{
      title: 'Add your business',
      body: 'Enter your business name, then set your goals to help Ol-ga find matches.',
      done: hasBusiness,
      action: { label: 'Add business', onPress: onBusiness },
    }] : []),
    {
      title: 'Find people you know',
      body: 'See who is already on Ol-ga, and invite the people who aren’t.',
      done: hasPeople,
      action: { label: 'Connect contacts', onPress: onInvite },
    },
    {
      title: 'See how well they fit',
      body: 'SCI™ counts people you’re connected with who match what you’re looking for at 30% or higher.',
      done: scored,
    },
  ];
  const next = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.title}>Get your index started</Text>
        <Text style={styles.count} accessibilityLabel={`${doneCount} of ${steps.length} steps done`}>
          {doneCount} of {steps.length}
        </Text>
      </View>
      {steps.map((s, i) => {
        const current = i === next;
        return (
          <View key={s.title} style={styles.step}>
            <View style={styles.rail}>
              <View style={[styles.dot, s.done && styles.dotDone, current && styles.dotCurrent]}>
                {s.done ? <Check size={13} color={colors.onBrand} strokeWidth={3} /> : <Text style={[styles.num, current && styles.numCurrent]}>{i + 1}</Text>}
              </View>
              {i < steps.length - 1 && <View style={[styles.line, s.done && styles.lineDone]} />}
            </View>
            <View style={styles.text}>
              <Text style={[styles.stepTitle, !s.done && !current && styles.waiting, s.done && styles.doneTitle]}>{s.title}</Text>
              {(current || !s.done) && <Text style={styles.body}>{s.body}</Text>}
              {current && s.action && (
                <PressScale track="sci_start_step" onPress={s.action.onPress} style={styles.action} accessibilityRole="button">
                  <Text style={styles.actionText}>{s.action.label}</Text>
                  <ChevronRight size={16} color={colors.onBrand} />
                </PressScale>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 14 },
    title: { fontSize: 15, fontWeight: semibold, color: colors.text, letterSpacing: -0.1 },
    count: { fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] },
    step: { flexDirection: 'row', gap: 12 },
    rail: { alignItems: 'center', width: 26 },
    dot: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
    dotDone: { backgroundColor: colors.liveFill, borderColor: colors.liveFill },
    dotCurrent: { borderColor: colors.brand },
    num: { fontSize: 12, fontWeight: semibold, color: colors.muted },
    numCurrent: { color: colors.brand },
    line: { flex: 1, width: 1.5, backgroundColor: colors.line, marginVertical: 4 },
    lineDone: { backgroundColor: colors.liveFill },
    text: { flex: 1, paddingBottom: 18, gap: 4, paddingTop: 3 },
    stepTitle: { fontSize: 14, fontWeight: semibold, color: colors.text },
    doneTitle: { color: colors.muted },
    waiting: { color: colors.muted },
    body: { fontSize: 12, lineHeight: 18, color: colors.muted },
    action: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, marginTop: 8, height: 38, paddingLeft: 16, paddingRight: 12, borderRadius: 19, backgroundColor: colors.brand },
    actionText: { fontSize: 13, fontWeight: semibold, color: colors.onBrand },
  });
