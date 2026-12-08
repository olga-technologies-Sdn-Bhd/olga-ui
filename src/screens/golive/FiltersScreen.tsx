import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { Screen } from '../../components/Screen';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { useLive } from '../../context/LiveContext';
import { Seniority } from '../../context/PrefsContext';
import { GoLiveStackParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<GoLiveStackParamList, 'Filters'>;

const LOOKING_FOR = ['Distribution partners', 'Investors', 'Talent suppliers', 'Customers', 'Co-founders'];
const INDUSTRIES = ['Telecom', 'Government', 'Venture', 'Education'];
const SENIORITIES: { key: Seniority; label: string }[] = [
  { key: 'manager', label: 'Manager' },
  { key: 'director', label: 'Director+' },
  { key: 'c-level', label: 'C-suite' },
];

// Board 07: intent on top, who you'll see below. The same filter governs who
// you see and who can send you a Commit. Saved on the phone (no Core field
// yet). "Add tags for this session" is gone: it competed with the intent.
export function FiltersScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { filters, setFilters, intentText, setIntentText, isLive, canEditIntent, markIntentEdited, runMatching } = useLive();
  const draftGoal = canEditIntent ? route.params?.draftGoal?.trim() : undefined;
  const [intent, setIntent] = useState(draftGoal || intentText);
  const [minMatch, setMinMatch] = useState(filters.minMatch);
  const [lookingFor, setLookingFor] = useState<string[]>(filters.lookingFor);
  const [industries, setIndustries] = useState<string[]>(filters.industries);
  const [seniority, setSeniority] = useState<Seniority>(filters.seniority);
  const [allowNearMatches, setAllowNearMatches] = useState(filters.allowNearMatches);
  const [shareIntentChanges, setShareIntentChanges] = useState(filters.shareIntentChanges);

  useEffect(() => {
    if (draftGoal) setIntent(draftGoal);
  }, [draftGoal]);

  function toggle(list: string[], setList: (v: string[]) => void, tag: string) {
    setList(list.includes(tag) ? list.filter((t) => t !== tag) : [...list, tag]);
  }

  function handleDone() {
    setFilters({ minMatch, lookingFor, industries, seniority, allowNearMatches, shareIntentChanges });
    const nextIntent = intent.trim();
    const intentChanged = canEditIntent && Boolean(nextIntent) && nextIntent !== intentText.trim();
    if (intentChanged) {
      setIntentText(nextIntent);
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
      <View style={styles.header}>
        <Text style={styles.h2}>Match filters</Text>
        <Button label="Save filters" small onPress={handleDone} />
      </View>

      <Text style={styles.sectionTitle}>What you're looking for</Text>
      {draftGoal && <Text style={styles.hint}>Review this draft. It won’t be used for matching until you save.</Text>}
      <TextInput
        value={intent}
        onChangeText={setIntent}
        editable={canEditIntent}
        placeholder="e.g. Find telco or GLC distribution partners for an AI workforce platform."
        placeholderTextColor={colors.muted}
        multiline
        style={[styles.intent, !canEditIntent && styles.intentLocked]}
        accessibilityLabel="What you're looking for"
      />
      <Text style={styles.hint}>
        {canEditIntent
          ? 'You can change this once per Go Live session. Saving while live updates your matches.'
          : 'You’ve already changed this for this session. You can edit it next time you Go Live.'}
      </Text>

      <View style={styles.divider} />
      <Text style={styles.sectionTitle}>Who you'll see</Text>

      <Text style={styles.label}>Looking for</Text>
      <View style={styles.tagRow}>
        {LOOKING_FOR.map((tag) => (
          <Pill key={tag} label={tag} tone={lookingFor.includes(tag) ? 'active' : 'default'} onPress={() => toggle(lookingFor, setLookingFor, tag)} />
        ))}
      </View>

      <Text style={styles.label}>Industry</Text>
      <View style={styles.tagRow}>
        {INDUSTRIES.map((tag) => (
          <Pill key={tag} label={tag} tone={industries.includes(tag) ? 'active' : 'default'} onPress={() => toggle(industries, setIndustries, tag)} />
        ))}
      </View>

      <Text style={styles.label}>Seniority</Text>
      <View style={styles.tagRow}>
        {SENIORITIES.map((s) => (
          <Pill key={s.key} label={s.label} tone={seniority === s.key ? 'active' : 'default'} onPress={() => setSeniority(s.key)} />
        ))}
      </View>

      <View style={styles.matchRow}>
        <Text style={styles.label}>Minimum match</Text>
        <Text style={styles.matchValue}>{minMatch}%</Text>
      </View>
      <Slider
        minimumValue={30}
        maximumValue={95}
        step={1}
        value={minMatch}
        onValueChange={setMinMatch}
        minimumTrackTintColor={colors.brand}
        maximumTrackTintColor={colors.track}
        thumbTintColor={colors.brand}
        accessibilityLabel="Minimum match"
      />

      <Card style={styles.toggles}>
        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.h3}>Allow requests below {minMatch}%</Text>
            <Text style={styles.hint}>When off, only members who meet your minimum match can send requests.</Text>
          </View>
          <ToggleSwitch on={allowNearMatches} onToggle={() => setAllowNearMatches((v) => !v)} />
        </View>
        <View style={styles.cardDivider} />
        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.h3}>Share changes to what you're looking for</Text>
            <Text style={styles.hint}>When off, your changes stay private.</Text>
          </View>
          <ToggleSwitch on={shareIntentChanges} onToggle={() => setShareIntentChanges((v) => !v)} />
        </View>
      </Card>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    header: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' },
    h2: { fontFamily: fonts.headingExtraBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    h3: { fontFamily: fonts.headingBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    sectionTitle: { fontFamily: fonts.monoBold, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: colors.muted, fontWeight: semibold, marginTop: 6 },
    label: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text, marginTop: 4 },
    hint: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, marginTop: 2 },
    intent: {
      // Every text box in the app is white, with a hairline edge.
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radius.md,
      padding: 14,
      minHeight: 84,
      fontSize: 14,
      lineHeight: 20,
      color: colors.text,
      textAlignVertical: 'top',
    },
    intentLocked: { opacity: 0.6 },
    divider: { height: 1, backgroundColor: colors.line, marginTop: 6 },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    matchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
    matchValue: { fontFamily: fonts.headingExtraBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    toggles: { gap: 14, marginTop: 6 },
    toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    cardDivider: { height: 1, backgroundColor: colors.line },
  });
