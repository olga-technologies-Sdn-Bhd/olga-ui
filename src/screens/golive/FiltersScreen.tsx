import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { Check } from 'lucide-react-native';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { IntentTextInput } from '../../components/IntentTextInput';
import { cleanIntentText } from '../../utils/intentText';
import { useLive } from '../../context/LiveContext';
import { Seniority } from '../../context/PrefsContext';
import { BackHeader } from '../../components/BackHeader';
import { GoLiveStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<GoLiveStackParamList, 'Filters'>;

const LOOKING_FOR = ['Distribution partners', 'Investors', 'Talent suppliers', 'Customers', 'Co-founders'];
const INDUSTRIES = ['Telecom', 'Government', 'Venture', 'Education'];
const SENIORITIES: { key: Seniority; label: string }[] = [
  { key: 'manager', label: 'Manager' },
  { key: 'director', label: 'Director+' },
  { key: 'c-level', label: 'C-suite' },
];
// Shown under "Other". A starting set until the full lists arrive.
const MORE_LOOKING_FOR = ['Suppliers', 'Advisors', 'Mentors', 'Technology partners'];
const MORE_INDUSTRIES = ['Fintech', 'SaaS', 'Healthcare', 'Retail', 'Manufacturing', 'Consulting'];
const MORE_SENIORITIES: { key: Seniority; label: string }[] = [
  { key: 'founder', label: 'Founder' },
  { key: 'vp', label: 'VP / Head' },
  { key: 'individual', label: 'Individual contributor' },
];

// The minimum score applies to the event matches returned to this member.
export function FiltersScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { filters, setFilters, intentText: general, setIntentText, eventWant, setEventWant, isLive, canEditIntent, markIntentEdited, runMatching, activeEvent } = useLive();
  const eventId = route.params?.eventId ?? (isLive ? activeEvent?.eventId : undefined);
  const intentText = eventId ? eventWant(eventId) : general;
  const draftGoal = canEditIntent ? route.params?.draftGoal?.trim() : undefined;
  const [intent, setIntent] = useState(draftGoal || intentText);
  const [minMatch, setMinMatch] = useState(filters.minMatch);
  const [lookingFor, setLookingFor] = useState<string[]>(filters.lookingFor);
  const [industries, setIndustries] = useState<string[]>(filters.industries);
  const [seniority, setSeniority] = useState<Seniority>(filters.seniority);
  // Which groups have "Other" open; one holding a saved extra starts open.
  const [open, setOpen] = useState(() => ({
    lookingFor: filters.lookingFor.some((t) => MORE_LOOKING_FOR.includes(t)),
    industries: filters.industries.some((t) => MORE_INDUSTRIES.includes(t)),
    seniority: MORE_SENIORITIES.some((x) => x.key === filters.seniority),
  }));

  useEffect(() => {
    if (draftGoal) setIntent(draftGoal);
  }, [draftGoal]);

  function toggle(list: string[], setList: (v: string[]) => void, tag: string) {
    setList(list.includes(tag) ? list.filter((t) => t !== tag) : [...list, tag]);
  }

  const cleanIntent = cleanIntentText(intent);
  const canSave = !canEditIntent || cleanIntent !== null;

  function handleDone() {
    if (!canSave) return;
    setFilters({ ...filters, minMatch, lookingFor, industries, seniority });
    const nextIntent = cleanIntent ?? intentText;
    const intentChanged = canEditIntent && nextIntent !== intentText;
    if (intentChanged) {
      if (eventId) setEventWant(eventId, nextIntent);
      else setIntentText(nextIntent);
      // "This will find you new matches": once per live session.
      if (isLive) markIntentEdited();
    }
    // Minimum match is the only filter matching uses; a new one (e.g. from
    // "Widen my filter") or a new intent needs a fresh search.
    if (isLive && (intentChanged || minMatch !== filters.minMatch)) {
      runMatching({ intentText: intentChanged ? nextIntent : undefined, minMatch }).catch(() => {});
    }
    navigation.goBack();
  }

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Match filters" right={
          <Pressable track="save_filters" onPress={handleDone} hitSlop={8} accessibilityRole="button" accessibilityLabel="Save" disabled={!canSave} accessibilityState={{ disabled: !canSave }} style={({ pressed }) => [styles.save, (!canSave || pressed) && styles.pressed]}>
            <Check size={20} color={colors.onInk} strokeWidth={2.6} />
          </Pressable>
        } />

      <View style={styles.group}>
        <Text style={styles.heading}>What you're looking for</Text>
        <Text style={styles.hint}>For this session only. Your saved goals and SCI stay unchanged.</Text>
        {draftGoal && <Text style={styles.hint}>Review this draft. It won’t be used for matching until you save.</Text>}
        <IntentTextInput kind="want" value={intent} onChangeText={setIntent} editable={canEditIntent} />
        <Text style={styles.hint}>
          {canEditIntent
            ? 'You can change this once per Go Live session. Saving while live updates your matches.'
            : 'You’ve already changed this for this session. You can edit it next time you Go Live.'}
        </Text>
      </View>

      <View style={styles.divider} />

      <View style={styles.group}>
        <Text style={styles.heading}>Event matches</Text>
        <Text style={styles.label}>Looking for</Text>
        <View style={styles.tagRow}>
          {[...LOOKING_FOR, ...MORE_LOOKING_FOR.filter((t) => open.lookingFor || lookingFor.includes(t))].map((tag) => (
            <Chip key={tag} label={tag} on={lookingFor.includes(tag)} onPress={() => toggle(lookingFor, setLookingFor, tag)} track="filter_looking_for" styles={styles} />
          ))}
          <OtherChip open={open.lookingFor} onPress={() => setOpen((o) => ({ ...o, lookingFor: !o.lookingFor }))} track="filter_looking_for_other" styles={styles} />
        </View>

        <Text style={styles.label}>Industry</Text>
        <View style={styles.tagRow}>
          {[...INDUSTRIES, ...MORE_INDUSTRIES.filter((t) => open.industries || industries.includes(t))].map((tag) => (
            <Chip key={tag} label={tag} on={industries.includes(tag)} onPress={() => toggle(industries, setIndustries, tag)} track="filter_industry" styles={styles} />
          ))}
          <OtherChip open={open.industries} onPress={() => setOpen((o) => ({ ...o, industries: !o.industries }))} track="filter_industry_other" styles={styles} />
        </View>

        <Text style={styles.label}>Seniority</Text>
        <View style={styles.tagRow}>
          {[...SENIORITIES, ...MORE_SENIORITIES.filter((x) => open.seniority || seniority === x.key)].map((x) => (
            <Chip key={x.key} label={x.label} on={seniority === x.key} onPress={() => setSeniority(x.key)} track="filter_seniority" styles={styles} />
          ))}
          <OtherChip open={open.seniority} onPress={() => setOpen((o) => ({ ...o, seniority: !o.seniority }))} track="filter_seniority_other" styles={styles} />
        </View>
      </View>

      <View style={styles.divider} />

      <View style={styles.groupTight}>
        <View style={styles.matchRow}>
          <Text style={styles.heading}>Minimum relevance</Text>
          <Text style={styles.matchValue}>{minMatch}%</Text>
        </View>
        <Text style={styles.hint}>Only people who fit at least this well show up.</Text>
        <Slider
          style={styles.slider}
          minimumValue={30}
          maximumValue={95}
          step={1}
          value={minMatch}
          onValueChange={setMinMatch}
          minimumTrackTintColor={colors.ink}
          maximumTrackTintColor={colors.track}
          thumbTintColor={colors.ink}
          accessibilityLabel="Minimum score for results in event matching"
        />
      </View>
    </Screen>
  );
}

// A filter chip: compact, filled in ink when chosen.
function Chip({ label, on, onPress, track, styles }: { label: string; on: boolean; onPress: () => void; track: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <Pressable
      track={track}
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

// Opens and closes the extra choices of its group.
function OtherChip({ open, onPress, track, styles }: { open: boolean; onPress: () => void; track: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <Pressable
      track={track}
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel="Other"
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
    >
      <Text style={styles.chipText}>{open ? 'Other −' : 'Other +'}</Text>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    group: { gap: 8 },
    groupTight: { gap: 2 },
    heading: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    label: { fontSize: 12.5, color: colors.muted, marginTop: 4 },
    hint: { fontSize: 12, lineHeight: 17, color: colors.muted },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: -4 },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { height: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    chipText: { fontSize: 13, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.onInk },
    pressed: { opacity: 0.7 },
    // Save: a round ink tick, top right.
    save: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
    matchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    matchValue: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    slider: { marginHorizontal: -8, height: 36 },
  });
