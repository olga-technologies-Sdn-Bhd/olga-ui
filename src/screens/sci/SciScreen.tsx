import { features } from '../../config/features';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ArrowLeft, Briefcase, ChevronRight, Info, Search, UserPlus } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../../api/core';
import type { SciContact } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { NetworkRing } from '../../components/sci/NetworkRing';
import { SciPageSkeleton } from '../../components/sci/SciPageSkeleton';
import { SciRefreshStatus } from '../../components/sci/SciRefreshStatus';
import { SciPersonSheet } from '../../components/sci/SciPerson';
import { SciStartSteps } from '../../components/sci/SciStartSteps';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList } from '../../navigation/types';
import { LayerKey, LAYERS, layerColor, layerOf, sciContactTag } from '../../sci/layers';
import { isUpdatingScores } from '../../sci/pendingScores';
import { connectionProblem, GENERIC_PROBLEM, safeLogLine } from '../../sci/problems';
import { countOrNull, displayScore, formatCount, interactionLabel, isHistory, readSciPages, sameSciSnapshot } from '../../sci/score';
import { useBackoffPoll } from '../../sci/useBackoffPoll';
import { useSciSummaryState } from '../../sci/useSciSummaryState';
import { useBusiness } from '../../sci/useBusiness';
import { useDesignations } from '../../sci/useDesignations';
import { useQuickInvite } from '../../sci/useQuickInvite';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Sci'>;

// Follow every cursor so the layer filters include all contacts.
const PAGE = 100;

type Filter = 'ALL' | LayerKey;

// The member's 150 as in the prototype: the ring with the count, the four
// circles (Strategic 5, Deal 15, Verified 50, Active 150) as a legend and
// filter chips, then everyone by match score. Every number is the server's;
// scoring runs in the background, so the last numbers stay while it updates.
export function SciScreen(props: Props) {
  const { memberId } = useAuth();
  return <MemberSciScreen key={memberId ?? 'signed-out'} {...props} />;
}

const ROWS_PER_PAGE = 50;

function MemberSciScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { name, memberId } = useAuth();
  const [focusKey, setFocusKey] = useState(0);
  const { business } = useBusiness(focusKey);
  const { inviteState, invite: quickInvite, canShareAgain, shareAgain } = useQuickInvite(business?.venture_id ?? route.params?.ventureId);
  const ventureId = business?.venture_id ?? route.params?.ventureId ?? '';
  const { summary, displayedSummary, acceptSummary: setSummary } = useSciSummaryState(memberId);
  const [items, setItems] = useState<SciContact[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  const [person, setPerson] = useState<SciContact | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');
  // Members can import thousands of contacts: draw the list a page at a time
  // so the screen stays quick to open and scroll.
  const [visible, setVisible] = useState(ROWS_PER_PAGE);
  const [explain, setExplain] = useState(false);
  const isTabRoot = navigation.getState().routes[0]?.key === route.key;
  const loadSequence = useRef(0);
  const itemsRef = useRef<SciContact[]>([]);

  const report = (what: string, e: unknown) => {
    const line = safeLogLine(what, e);
    if (line) console.warn(line);
  };

  // Whatever is on screen stays if a call fails; the list reports its own
  // failure only when it has nothing to show.
  const loadAll = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const readPeople = () => readSciPages(
      cursor => coreApi.getSciContacts({ limit: PAGE, cursor }),
      () => sequence === loadSequence.current,
    );
    try {
      let before = await coreApi.getSciSummary();
      for (let attempt = 0; attempt < 2; attempt++) {
        if (sequence !== loadSequence.current) return;
        const people = await readPeople();
        const after = await coreApi.getSciSummary();
        if (sequence !== loadSequence.current) return;
        // Reject pages spanning a publication, block or removal.
        if (sameSciSnapshot(before, after)) {
          setPerson(old => old ? people.find(p => p.link_id === old.link_id) ?? null : null);
          setSummary(after);
          itemsRef.current = people;
          setItems(people);
          setProblem(null);
          break;
        }
        if (attempt === 1) throw new Error('SCI changed during refresh');
        before = after;
      }
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      report('Load SCI contacts', error);
      if (itemsRef.current.length === 0) setProblem(connectionProblem(error) ?? GENERIC_PROBLEM);
    }
    setLooked(true);
  }, [setSummary]);

  useFocusEffect(
    useCallback(() => {
      loadAll();
      setFocusKey((k) => k + 1);
      const sub = AppState.addEventListener('change', state => {
        if (state === 'active') loadAll();
      });
      return () => { loadSequence.current++; sub.remove(); };
    }, [loadAll])
  );

  // While the server recalculates, or a saved intent is still queued, look at
  // the summary every few seconds; once the new scores are in, read the lists
  // again. Idle checks pick up remote changes; the last counts stay visible.
  const updating = isUpdatingScores(memberId, summary);
  const { timedOut, refresh: restartPolling } = useBackoffPoll(
    async () => {
      const sequence = loadSequence.current;
      const s = await coreApi.getSciSummary();
      if (sequence !== loadSequence.current) return false;
      const changed = s.as_of !== summary?.as_of || s.e_tag !== summary?.e_tag;
      const pending = isUpdatingScores(memberId, s);
      if (changed && (!pending || s.published_projection_version != null)) await loadAll();
      else setSummary(s);
      return !pending;
    },
    { enabled: !!memberId, slowDelayMs: 30000, settledDelayMs: 15000 }
  );

  const invite = () => {
    setPerson(null);
    navigation.navigate('ConnectContacts', { ventureId: ventureId || undefined });
  };
  const inviteFromSheet = async () => {
    if (!person) return;
    await quickInvite(person.link_id);
    loadAll();
  };
  const openBusiness = () => navigation.navigate('Business');
  const openSearch = () => navigation.navigate('SciPeople', { ventureId: ventureId || undefined });

  const sciCount = countOrNull(displayedSummary?.sci_count);
  const people = useMemo(
    () => items.filter((c) => !isHistory(c)).sort((a, b) => (displayScore(b.score) ?? -1) - (displayScore(a.score) ?? -1)),
    [items]
  );
  const inLayer = (key: LayerKey) => people.filter((c) => c.layer_code === key);
  const shown = filter === 'ALL' ? people : inLayer(filter);
  // The ring shows the closest people: inner circles first, then best scores.
  const closest = useMemo(
    () =>
      people.filter(c => c.counts_in_sci).sort((a, b) => (a.layer_ordinal ?? 99) - (b.layer_ordinal ?? 99) || (displayScore(b.score) ?? -1) - (displayScore(a.score) ?? -1)),
    [people]
  );
  const empty = looked && items.length === 0 && !problem;
  const roles = useDesignations(people);

  const header = (
      <View style={styles.header}>
      {!isTabRoot && (
        <Pressable track="back" onPress={() => navigation.goBack()} hitSlop={12} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
          <ArrowLeft size={24} color={colors.text} />
        </Pressable>
      )}
      <Text style={styles.title} accessibilityRole="header">
        {'Network'}
      </Text>
      <Pressable track="sci_search" onPress={openSearch} hitSlop={8} style={styles.headerIcon} accessibilityRole="button" accessibilityLabel="Search your network">
        <Search size={22} color={colors.text} strokeWidth={2} />
      </Pressable>
      <Pressable track="sci_add" onPress={invite} hitSlop={8} style={styles.headerIcon} accessibilityRole="button" accessibilityLabel="Connect contacts">
        <UserPlus size={22} color={colors.text} strokeWidth={2} />
      </Pressable>
    </View>
  );

  return (
    <Screen onRefresh={loadAll} contentStyle={styles.content} header={header}>

      {!summary && !looked ? (
        <SciPageSkeleton />
      ) : (
        <>
          {/* What the number is: tap for how it works. */}
          <Pressable track="sci_explain" onPress={() => setExplain(true)} hitSlop={8} accessibilityRole="button" style={styles.sciLabel}>
            <Text style={styles.sciLabelText}>Social Capital Index (SCI™)</Text>
            <Info size={14} color={colors.muted} strokeWidth={2.2} />
          </Pressable>
          <Text style={styles.sub}>Connections with a match of 30% or higher. Tap the info icon to learn more.</Text>
          <NetworkRing count={sciCount} goal={countOrNull(displayedSummary?.goal?.goal_value)} people={closest} meInitials={initialsOf(name ?? '')} />
          {(updating || !!summary) && <SciRefreshStatus summary={summary} onSetup={() => navigation.navigate('Business', { setup: true })} updating={updating} slow={timedOut} onRetry={restartPolling} />}

          <View style={styles.legend}>
            {LAYERS.map((l) => (
              <View key={l.key} style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: layerColor(l.key, colors) }]} />
                <Text style={styles.legendText}>{l.label}</Text>
              </View>
            ))}
          </View>
        </>
      )}

      <Pressable track="sci_waitlist" onPress={() => navigation.navigate('SciPeople', { band: 'WAITLIST', ventureId: ventureId || undefined })} style={styles.linkRow} accessibilityRole="button">
        <View style={styles.rowText}>
          <Text style={styles.name}>Highly matched</Text>
          <Text style={styles.sub}>{displayedSummary ? `${formatCount(displayedSummary.waitlist_count)} contacts` : 'View contacts'}</Text>
        </View>
        <ChevronRight size={18} color={colors.muted} />
      </Pressable>

      {empty && (
        <Card style={styles.startCard}>
          <SciStartSteps hasBusiness={!!business} hasPeople={false} scored={false} onBusiness={openBusiness} onInvite={invite} />
        </Card>
      )}

      {problem && items.length === 0 && (
        <View style={styles.problem}>
          <Text style={styles.problemText}>{problem}</Text>
          <Button track="try_again" label="Try again" variant="secondary" small onPress={loadAll} />
        </View>
      )}

      {people.length > 0 && (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsWrap} contentContainerStyle={styles.chips}>
            {[{ key: 'ALL' as Filter, label: 'All', count: people.length }, ...LAYERS.map((l) => ({ key: l.key as Filter, label: l.label, count: `(${inLayer(l.key).length}/${l.size})` }))].map(
              (chip) => {
                const on = filter === chip.key;
                return (
                  <Pressable
                    track="sci_filter"
                    key={chip.key}
                    onPress={() => { setFilter(chip.key); setVisible(ROWS_PER_PAGE); }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    style={[styles.chip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{chip.label}</Text>
                    <Text style={[styles.chipCount, on && styles.chipTextOn]}>{chip.count}</Text>
                  </Pressable>
                );
              }
            )}
          </ScrollView>

          <View style={styles.list}>
            {shown.length === 0 ? (
              <Text style={styles.none}>No one in this circle yet. Meetings you both confirm help contacts move into closer circles.</Text>
            ) : (
              shown.slice(0, visible).map((c) => <PersonRow key={c.link_id} c={c} role={roles[c.link_id]} invite={inviteState[c.link_id]} onInvite={() => (canShareAgain(c.link_id) ? shareAgain(c.link_id) : quickInvite(c.link_id))} onPress={() => navigation.navigate('SciPerson', { contact: c, role: roles[c.link_id], ventureId: business?.venture_id ?? route.params?.ventureId })} styles={styles} colors={colors} />)
            )}
          </View>
          {shown.length > visible && (
            <Button
              track="sci_show_more"
              label={`Show more (${formatCount(shown.length - visible)} left)`}
              variant="secondary"
              small
              onPress={() => setVisible(v => v + ROWS_PER_PAGE)}
              style={styles.more}
            />
          )}

          {features.sciBusiness && (
            <Pressable track="sci_business" onPress={openBusiness} style={styles.linkRow} accessibilityRole="button">
              <View style={styles.linkIcon}>
                <Briefcase size={18} color={colors.text} strokeWidth={1.8} />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.name}>{business ? 'Your business' : 'Add your business'}</Text>
                <Text style={styles.sub}>{business ? `${business.name} · View goals or connect contacts` : 'Set your goals to find relevant people'}</Text>
              </View>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
          )}
        </>
      )}

      <BottomSheet visible={explain} onClose={() => setExplain(false)} title="Your Social Capital Index™" subtitle="How many people in your network can really help with your goals.">
        <View style={styles.explain}>
          <Text style={styles.explainText}>
            <Text style={styles.explainStrong}>The number</Text> counts people you’re connected with on Ol-ga who fit your goals 30% or more.
            {countOrNull(summary?.goal?.goal_value) ? ` Your goal is ${countOrNull(summary?.goal?.goal_value)!.toLocaleString('en-US')}.` : ''}
          </Text>
          <Text style={styles.explainText}>
            <Text style={styles.explainStrong}>The % by each person</Text> is how well they fit your business and what you’re looking for. Estimated matches use profile or contact details. They count from 30% once connected, and can change when the person adds their offer and needs.
          </Text>
          <Text style={styles.explainText}>
            <Text style={styles.explainStrong}>The circles</Text> (Strategic 5, Deal 15, Verified 50, Active 150) are your closest people. Meetings you both confirm move people inward.
          </Text>
          <Button track="sci_explain_done" label="Got it" onPress={() => setExplain(false)} />
        </View>
      </BottomSheet>

      <SciPersonSheet person={person} onClose={() => setPerson(null)} onInvite={inviteFromSheet} inviteState={person ? inviteState[person.link_id] : undefined} />
    </Screen>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function PersonRow({ c, role, invite, onInvite, onPress, styles, colors }: { c: SciContact; role?: string; invite?: 'sending' | 'sent'; onInvite: () => void; onPress: () => void; styles: Styles; colors: ThemeColors }) {
  const layer = layerOf(c);
  const tag = sciContactTag(c);
  const score = displayScore(c.score);
  const ring = layer ? layerColor(layer.key, colors) : 'transparent';
  return (
    <Pressable
      track="sci_person"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${c.label}${role ? `, ${role}` : ''}${tag ? `, ${tag}` : ''}${score !== null ? `, ${score}% match` : ''}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.avatarRing, { borderColor: ring }]}>
        <Avatar initials={initialsOf(c.label)} memberId={c.contact_member_id || undefined} size="md" />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.name}>{c.label}</Text>
        {!!role && <Text style={styles.role}>{role}</Text>}
        {!!tag && <Text style={[styles.tag, layer && { color: layerColor(layer.key, colors) }]}>{tag}</Text>}
        {!!c.last_interaction && <Text style={styles.sub} numberOfLines={1}>{interactionLabel(c.last_interaction)}</Text>}
      </View>
      {score !== null && <Text style={[styles.score, c.is_estimated && styles.scoreEstimated]}>{score}%</Text>}
      {/* Imported contacts not on Ol-ga yet can be invited from the list.
          Once sent, the button shares the same link again. */}
      {c.lifecycle_state === 'ESTIMATED' && (
        <Button
          track="sci_row_invite"
          label={invite === 'sent' ? 'Invited' : invite === 'sending' ? 'Inviting…' : 'Invite'}
          variant={invite === 'sent' ? 'ghost' : 'secondary'}
          small
          disabled={invite === 'sending'}
          onPress={onInvite}
          accessibilityLabel={invite === 'sent' ? `Share ${c.label}'s invitation again` : `Invite ${c.label} to Ol-ga`}
        />
      )}
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { gap: 0 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
    back: { width: 36, height: 40, justifyContent: 'center', marginLeft: -4 },
    title: { flex: 1, fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, letterSpacing: -0.3 },
    headerIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    sciLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, alignSelf: 'center', marginBottom: 2 },
    sciLabelText: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.muted, letterSpacing: 0.2 },
    explain: { gap: 12, paddingTop: 4 },
    explainText: { fontSize: 14, lineHeight: 20, color: colors.muted },
    explainStrong: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
    legend: { flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 6 },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    legendText: { fontSize: 12, color: colors.muted },
    chipsWrap: { marginTop: 14, marginHorizontal: -20 },
    chips: { paddingHorizontal: 20, gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 14, borderRadius: 17, borderWidth: 1, borderColor: colors.outline },
    chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
    chipCount: { fontSize: 13, color: colors.muted },
    chipTextOn: { color: colors.onInk },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pressed: { opacity: 0.6 },
    avatarRing: { width: 50, height: 50, borderRadius: 25, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center' },
    rowText: { flex: 1, gap: 1 },
    more: { marginTop: 12 },
    name: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    role: { fontSize: 13.5, lineHeight: 18, color: colors.muted },
    tag: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.muted, marginTop: 1 },
    sub: { fontSize: 13, color: colors.muted },
    score: { fontFamily: fonts.bodyBold, fontSize: 16, fontWeight: semibold, color: colors.positive, fontVariant: ['tabular-nums'] },
    scoreEstimated: { color: colors.muted },
    list: { marginTop: 6 },
    none: { fontSize: 14, color: colors.muted, paddingVertical: 16 },
    startCard: { marginTop: 16 },
    problem: { marginTop: 16, gap: 10, alignItems: 'flex-start' },
    problemText: { fontSize: 14, color: colors.text },
    linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, marginTop: 6 },
    linkIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
  });
