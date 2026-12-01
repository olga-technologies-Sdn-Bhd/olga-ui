import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ArrowLeft, Briefcase, ChevronRight, UserPlus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../../api/core';
import type { SciContact, SciReachOut, SciSummary } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { Screen } from '../../components/Screen';
import { Reveal, RevealProvider } from '../../components/sci/Reveal';
import { SciBandBar } from '../../components/sci/SciBandBar';
import { SciHeroRing } from '../../components/sci/SciHeroRing';
import { SciOrbit } from '../../components/sci/SciOrbit';
import { SciScoreDial } from '../../components/sci/SciScoreDial';
import { useReduceMotion } from '../../components/sci/useReduceMotion';
import { HomeStackParamList } from '../../navigation/types';
import { sciColors } from '../../sci/palette';
import { connectionProblem, GENERIC_PROBLEM, safeLogLine } from '../../sci/problems';
import {
  appendPage,
  bandLabel,
  countOrNull,
  displayScore,
  formatCount,
  humanize,
  isHistory,
  isRecalculating,
  lifecycleLabel,
  reachOutName,
  refreshFirstPage,
} from '../../sci/score';
import { useBackoffPoll } from '../../sci/useBackoffPoll';
import { useBusiness } from '../../sci/useBusiness';
import { BandKey, bandParts, goalView, initialsOf, ORBIT_CAP, orbitPeople } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Sci'>;

// "Reach out" starts with three people; "See more" follows the server's cursor.
const REACH_OUT_FIRST = 3;
// The people list opens short; "Show all" reveals the rest already loaded.
const LIST_FIRST = 8;

const FILTERS: { key: BandKey | null; label: string }[] = [
  { key: null, label: 'All' },
  { key: 'NETWORK', label: 'Network' },
  { key: 'WAITLIST', label: 'Waitlist' },
  { key: 'REPOSITORY', label: 'Repository' },
];


function updatedOn(iso: string | null | undefined): string {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// The member's Social Capital Index, picture first: the index in a ring that
// fills towards their goal, the bands, the people one step away, and the
// network as an orbit around them; then the people themselves. Every number
// is the server's. Scoring runs in the background, so the last numbers stay
// on screen while they are recalculated.
export function SciScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const palette = useMemo(() => sciColors(colors), [colors]);
  const BAND_COLOR: Record<BandKey, string> = { NETWORK: palette.network, WAITLIST: palette.waitlist, REPOSITORY: palette.repository };
  const reduceMotion = useReduceMotion();
  const [focusKey, setFocusKey] = useState(0);
  const { business } = useBusiness(focusKey);
  const ventureId = business?.venture_id ?? route.params?.ventureId ?? '';
  const [summary, setSummary] = useState<SciSummary | null>(null);
  const [items, setItems] = useState<SciContact[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [reach, setReach] = useState<SciReachOut[]>([]);
  const [reachCursor, setReachCursor] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [band, setBand] = useState<BandKey | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [person, setPerson] = useState<SciContact | null>(null);
  const [scrollY, setScrollY] = useState<Animated.Value | null>(null);
  const itemsRef = useRef<SciContact[]>([]);
  // Once a later page is loaded, a refresh no longer moves the cursor back.
  const pagedOn = useRef(false);

  const show = (next: SciContact[]) => {
    itemsRef.current = next;
    setItems(next);
  };

  const report = (what: string, e: unknown) => {
    const line = safeLogLine(what, e);
    if (line) console.warn(line);
  };

  // Everything, from the first pages. Whatever is on screen stays if a call
  // fails; each part reports its own failure only when it has nothing to show.
  const loadAll = useCallback(async () => {
    const [s, c, r] = await Promise.allSettled([
      coreApi.getSciSummary(),
      coreApi.getSciContacts(),
      coreApi.getSciReachOut({ limit: REACH_OUT_FIRST }),
    ]);
    if (s.status === 'fulfilled') setSummary(s.value);
    else report('Load SCI summary', s.reason);
    if (c.status === 'fulfilled') {
      const page = c.value;
      show(refreshFirstPage(itemsRef.current, Array.isArray(page.items) ? page.items : []));
      if (!pagedOn.current) setCursor(page.next_cursor ?? null);
      setProblem(null);
    } else {
      report('Load SCI contacts', c.reason);
      if (itemsRef.current.length === 0) setProblem(connectionProblem(c.reason) ?? GENERIC_PROBLEM);
    }
    if (r.status === 'fulfilled') {
      setReach(Array.isArray(r.value.items) ? r.value.items : []);
      setReachCursor(r.value.next_cursor ?? null);
    } else {
      report('Load reach-out', r.reason);
    }
    setLooked(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAll();
      setFocusKey((k) => k + 1);
    }, [loadAll])
  );

  // While the server says it is recalculating, look at the summary every few
  // seconds; once it is READY, read the lists again and stop.
  const recalculating = isRecalculating(summary);
  const { timedOut, refresh } = useBackoffPoll(
    async () => {
      const s = await coreApi.getSciSummary();
      setSummary(s);
      if (isRecalculating(s)) return false;
      await loadAll();
      return true;
    },
    { enabled: recalculating }
  );

  const moreContacts = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await coreApi.getSciContacts({ cursor });
      pagedOn.current = true;
      show(appendPage(itemsRef.current, page.items));
      setCursor(page.next_cursor ?? null);
    } catch (e) {
      report('Load more contacts', e);
      setProblem(connectionProblem(e) ?? GENERIC_PROBLEM);
    } finally {
      setLoadingMore(false);
    }
  };

  const moreReachOut = async () => {
    if (!reachCursor) return;
    try {
      const page = await coreApi.getSciReachOut({ cursor: reachCursor });
      setReach((prev) => [...prev, ...page.items.filter((i) => !prev.some((p) => p.recommendation_id === i.recommendation_id))]);
      setReachCursor(page.next_cursor ?? null);
    } catch (e) {
      report('Load more reach-out', e);
    }
  };

  const invite = () => {
    setPerson(null);
    navigation.navigate('Invite', { ventureId: ventureId || undefined });
  };
  const openBusiness = () => navigation.navigate('Business');
  const pickBand = (b: BandKey | null) => {
    setBand(b);
    setShowAll(false);
  };

  const sciCount = countOrNull(summary?.sci_count);
  const potential = countOrNull(summary?.potential_count);
  const total = countOrNull(summary?.total_contact_count) ?? items.length;
  const goal = goalView(summary?.goal, sciCount);
  const change = countOrNull(summary?.month_change);
  const active = items.filter((c) => !isHistory(c));
  const history = items.filter(isHistory);
  const filtered = band ? active.filter((c) => c.band === band) : active;
  const listed = showAll ? filtered : filtered.slice(0, LIST_FIRST);
  const orbit = orbitPeople(items);
  const empty = looked && items.length === 0 && !problem;

  // The hero drifts up a little slower than the page and softens as it goes,
  // so the page feels layered rather than flat. Native driver, no JS per frame.
  const heroMotion =
    scrollY && !reduceMotion
      ? {
          transform: [{ translateY: scrollY.interpolate({ inputRange: [-200, 0, 400], outputRange: [0, 0, 56], extrapolate: 'clamp' }) }],
          opacity: scrollY.interpolate({ inputRange: [120, 420], outputRange: [1, 0.82], extrapolate: 'clamp' }),
        }
      : null;

  const row = (c: SciContact, muted = false) => {
    const score = displayScore(c.score);
    const b = bandLabel(c.band);
    const when = updatedOn(c.score_calculated_at);
    const life = lifecycleLabel(c.lifecycle_state);
    const detail = [life, c.is_estimated && life !== 'Estimated' ? 'Estimated' : null, muted && c.freeze_reason ? humanize(c.freeze_reason) : null]
      .filter(Boolean)
      .join(' · ');
    return (
      <Pressable
        key={c.link_id}
        onPress={() => setPerson(c)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${c.label}. ${detail}. ${score === null ? 'No score yet' : `Score ${score}`}${b ? `, ${b}` : ''}.`}
        accessibilityHint="Opens their details"
      >
        <Avatar initials={initialsOf(c.label)} size="md" memberId={c.contact_member_id ?? undefined} />
        <View style={styles.rowText}>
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
  };

  return (
    <Screen
      onRefresh={loadAll}
      renderHeader={(y) => <TopBar scrollY={y} onReady={setScrollY} onBack={() => navigation.goBack()} total={total} styles={styles} colors={colors} />}
    >
      <RevealProvider scrollY={scrollY}>
        <View style={styles.titleBlock}>
          <Text style={styles.heading}>Your network</Text>
          <Text style={styles.lead}>A private view of how your real-world relationships are evolving.</Text>
        </View>

        <Animated.View style={heroMotion}>
          <SciHeroRing
            count={summary ? sciCount : null}
            monthChange={change}
            potential={potential}
            goal={goal}
            recalculating={recalculating}
            stillUpdating={timedOut}
            onCheckAgain={() => {
              loadAll();
              refresh();
            }}
            businessName={business?.name ?? route.params?.name}
            onBusiness={openBusiness}
          />
        </Animated.View>

        {empty && (
          <Reveal>
            <Card>
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Your network starts here</Text>
                <Text style={styles.emptyBody}>
                  Invite people you already know. Ol-ga shows how well each one fits your business, and your index grows as they join.
                </Text>
                <Button label="Invite people" onPress={invite} style={styles.stretch} />
                {!business && (
                  <Pressable onPress={openBusiness} hitSlop={8} accessibilityRole="button" style={styles.textLink}>
                    <Text style={styles.link}>Add your business first</Text>
                  </Pressable>
                )}
              </View>
            </Card>
          </Reveal>
        )}

        {!empty && summary && (
          <Reveal>
            <Card>
              <SectionHead title="Where everyone sits" hint={`${formatCount(total)} ${total === 1 ? 'person' : 'people'} you know, by how well they fit`} styles={styles} />
              <View style={styles.gap}>
                <SciBandBar parts={bandParts(summary)} selected={band} onSelect={pickBand} />
              </View>
            </Card>
          </Reveal>
        )}

        {!empty && (!!potential || reach.length > 0) && (
          <Reveal>
            <Card>
              <View style={styles.stepHead}>
                <View style={styles.rowText}>
                  <Text style={styles.cardTitle}>
                    {potential ? (
                      <>
                        <Text style={styles.stepNum}>+{formatCount(potential)}</Text> one step away
                      </>
                    ) : (
                      'Reach out first'
                    )}
                  </Text>
                  <Text style={styles.cardSub}>
                    {potential ? 'They fit your business and count the moment they join or connect.' : 'The people most worth a message right now.'}
                  </Text>
                </View>
              </View>
              {reach.length > 0 && (
                <View style={styles.reach}>
                  {reach.map((r, i) => {
                    const c = items.find((x) => x.link_id === r.link_id);
                    const label = reachOutName(r, items);
                    return (
                      <View key={r.recommendation_id}>
                        {i > 0 && <View style={styles.rule} />}
                        <Pressable
                          onPress={() => c && setPerson(c)}
                          disabled={!c}
                          style={({ pressed }) => [styles.reachRow, pressed && styles.pressed]}
                          accessibilityRole={c ? 'button' : undefined}
                          accessibilityLabel={`${label}${r.reason_code ? `. ${humanize(r.reason_code)}` : ''}`}
                        >
                          <Avatar initials={initialsOf(label)} size="sm" memberId={r.contact_member_id || undefined} />
                          <View style={styles.rowText}>
                            <Text style={styles.reachName} numberOfLines={1}>
                              {label}
                            </Text>
                            {!!humanize(r.reason_code ?? '') && (
                              <Text style={styles.sub} numberOfLines={1}>
                                {humanize(r.reason_code ?? '')}
                              </Text>
                            )}
                          </View>
                          {c && <ChevronRight size={18} color={colors.muted} />}
                        </Pressable>
                      </View>
                    );
                  })}
                  {reachCursor && (
                    <Pressable onPress={moreReachOut} hitSlop={8} accessibilityRole="button" style={styles.textLink}>
                      <Text style={styles.link}>See more</Text>
                    </Pressable>
                  )}
                </View>
              )}
              <Button label="Invite people" onPress={invite} style={styles.cta} />
            </Card>
          </Reveal>
        )}

        {orbit.length > 0 && (
          <Reveal>
            <Card>
              <SectionHead title="Your network map" hint="You're at the centre. The closer someone sits, the better they fit." styles={styles} />
              <View style={styles.gap}>
                <SciOrbit people={orbit} hidden={Math.max(0, active.length - ORBIT_CAP)} selectedId={person?.link_id} onSelect={setPerson} />
              </View>
            </Card>
          </Reveal>
        )}

        {/* Room for "Your growth over time" once Core serves SCI history. */}

        {!empty && items.length === 0 && (
          <Reveal>
            <Card>
              {problem ? (
                <>
                  <Text style={styles.body}>{problem}</Text>
                  <Button label="Try again" variant="secondary" small onPress={loadAll} style={styles.action} />
                </>
              ) : (
                // Quiet placeholders in the shape of the list, so the page
                // doesn't jump when people arrive. No shimmer.
                <View accessible accessibilityLabel="Loading your network">
                  {[0, 1, 2].map((i) => (
                    <View key={i} style={styles.skelRow}>
                      <View style={styles.skelAvatar} />
                      <View style={styles.rowText}>
                        <View style={[styles.skelLine, { width: `${62 - i * 12}%` }]} />
                        <View style={[styles.skelLine, styles.skelShort]} />
                      </View>
                      <View style={styles.skelDial} />
                    </View>
                  ))}
                </View>
              )}
            </Card>
          </Reveal>
        )}

        {items.length > 0 && (
          <Reveal>
            <View style={styles.listHead}>
              <Text style={styles.section}>People</Text>
              <Text style={styles.sectionCount}>{formatCount(filtered.length)}</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterBleed} contentContainerStyle={styles.filters}>
              {FILTERS.map((f) => {
                const on = band === f.key;
                return (
                  <Pressable
                    key={f.label}
                    onPress={() => pickBand(f.key)}
                    style={[styles.filter, on && styles.filterOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                  >
                    {f.key && <View style={[styles.filterDot, { backgroundColor: BAND_COLOR[f.key] }]} />}
                    <Text style={[styles.filterText, on && styles.filterTextOn]}>{f.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Card>
              {listed.length === 0 ? (
                <Text style={styles.body}>No one in this band yet.</Text>
              ) : (
                listed.map((c, i) => (
                  <View key={c.link_id}>
                    {i > 0 && <View style={styles.rule} />}
                    {row(c)}
                  </View>
                ))
              )}
            </Card>
          </Reveal>
        )}
        {items.length > 0 && !showAll && filtered.length > LIST_FIRST && (
          <Button label={`Show all ${formatCount(filtered.length)}`} variant="secondary" onPress={() => setShowAll(true)} />
        )}
        {items.length > 0 && (showAll || filtered.length <= LIST_FIRST) && cursor && (
          <Button label="Show more" variant="secondary" loading={loadingMore} onPress={moreContacts} />
        )}
        {items.length > 0 && problem && <Text style={styles.sub}>{problem}</Text>}

        {history.length > 0 && (
          <Reveal>
            <Text style={[styles.section, styles.historyHead]}>History</Text>
            <Card>
              {history.map((c, i) => (
                <View key={c.link_id}>
                  {i > 0 && <View style={styles.rule} />}
                  {row(c, true)}
                </View>
              ))}
            </Card>
          </Reveal>
        )}

        {items.length > 0 && (
          <Reveal>
            <Card>
              <Pressable onPress={openBusiness} style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]} accessibilityRole="button">
                <View style={styles.linkIcon}>
                  <Briefcase size={18} color={colors.text} strokeWidth={1.8} />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.reachName}>{business ? 'What you offer and want' : 'Add your business'}</Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {business ? `${business.name} · scores follow what you say here` : 'Scores are worked out against it'}
                  </Text>
                </View>
                <ChevronRight size={18} color={colors.muted} />
              </Pressable>
              <View style={styles.rule} />
              <Pressable onPress={invite} style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]} accessibilityRole="button">
                <View style={styles.linkIcon}>
                  <UserPlus size={18} color={colors.text} strokeWidth={1.8} />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.reachName}>Invite more people</Text>
                  <Text style={styles.sub}>From your phone's contacts</Text>
                </View>
                <ChevronRight size={18} color={colors.muted} />
              </Pressable>
            </Card>
          </Reveal>
        )}
      </RevealProvider>

      <BottomSheet visible={!!person} onClose={() => setPerson(null)} title={person?.label}>
        {person && <PersonDetail c={person} styles={styles} onInvite={invite} />}
      </BottomSheet>
    </Screen>
  );
}

type Styles = ReturnType<typeof makeStyles>;

// Pinned over the page: the back button always, and a small title that fades
// in once the big one has scrolled away (as iOS does), on a ground that
// fades in with it.
function TopBar({
  scrollY,
  onReady,
  onBack,
  total,
  styles,
  colors,
}: {
  scrollY: Animated.Value;
  onReady: (v: Animated.Value) => void;
  onBack: () => void;
  total: number;
  styles: Styles;
  colors: ThemeColors;
}) {
  useEffect(() => onReady(scrollY), [scrollY, onReady]);
  const fade = scrollY.interpolate({ inputRange: [40, 90], outputRange: [0, 1], extrapolate: 'clamp' });
  return (
    <View style={styles.topBar}>
      <Animated.View style={[styles.topGround, { opacity: fade }]} pointerEvents="none" />
      <Pressable onPress={onBack} hitSlop={12} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
        <ArrowLeft size={24} color={colors.text} />
      </Pressable>
      <Animated.Text style={[styles.topTitle, { opacity: fade }]} numberOfLines={1} pointerEvents="none">
        Your network
      </Animated.Text>
      <View style={styles.topRight}>{total > 0 && <Pill label={`${formatCount(total)} ${total === 1 ? 'person' : 'people'}`} />}</View>
    </View>
  );
}

function SectionHead({ title, hint, styles }: { title: string; hint?: string; styles: Styles }) {
  return (
    <View>
      <Text style={styles.cardTitle}>{title}</Text>
      {!!hint && <Text style={styles.cardSub}>{hint}</Text>}
    </View>
  );
}

function PersonDetail({ c, styles, onInvite }: { c: SciContact; styles: Styles; onInvite: () => void }) {
  const score = displayScore(c.score);
  const b = bandLabel(c.band);
  const canInvite = c.lifecycle_state === 'ESTIMATED';
  return (
    <View style={styles.sheet}>
      <View style={styles.sheetTop}>
        <SciScoreDial score={score} band={c.band} estimated={c.is_estimated} size={76} />
        <View style={styles.rowText}>
          <Text style={styles.sheetFit}>{score === null ? 'No score yet' : `${score}% fit`}</Text>
          <Text style={styles.sub}>{[b, lifecycleLabel(c.lifecycle_state)].filter(Boolean).join(' · ')}</Text>
        </View>
      </View>
      {c.counts_in_sci && <Pill label="Counts in your index" tone="positive" />}
      {c.is_estimated && <Text style={styles.body}>An estimate from what you know about them. It firms up once they join Ol-ga.</Text>}
      {!!updatedOn(c.score_calculated_at) && <Text style={styles.sub}>Updated {updatedOn(c.score_calculated_at)}</Text>}
      {canInvite && <Button label="Invite to Ol-ga" onPress={onInvite} />}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    sub: { fontSize: 12, color: colors.muted },
    muted: { color: colors.muted },
    topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10, minHeight: 44 },
    topGround: { position: 'absolute', left: 0, right: 0, bottom: 0, top: -120, backgroundColor: colors.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginLeft: -6 },
    topTitle: { position: 'absolute', left: 64, right: 64, bottom: 20, textAlign: 'center', fontSize: 16, fontWeight: semibold, color: colors.text },
    topRight: { marginLeft: 'auto' },
    titleBlock: { gap: 4, marginBottom: 2 },
    heading: { fontFamily: fonts.headingBold, fontSize: 30, fontWeight: semibold, color: colors.text, letterSpacing: -0.6 },
    lead: { fontSize: 14, lineHeight: 20, color: colors.muted },
    link: { fontSize: 14, fontWeight: semibold, color: colors.accent },
    textLink: { alignSelf: 'center', paddingVertical: 8 },
    section: { fontSize: 12, fontWeight: semibold, color: colors.muted, textTransform: 'uppercase', letterSpacing: 1 },
    sectionCount: { fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] },
    historyHead: { marginTop: 8, marginBottom: 8 },
    cardTitle: { fontSize: 17, fontWeight: semibold, color: colors.text, letterSpacing: -0.2 },
    cardSub: { fontSize: 13, lineHeight: 18, color: colors.muted, marginTop: 3 },
    gap: { marginTop: 16 },
    stepHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    stepNum: { color: colors.positive },
    reach: { marginTop: 12 },
    reachRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 48 },
    reachName: { fontSize: 15, fontWeight: semibold, color: colors.text },
    cta: { marginTop: 14 },
    listHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, marginBottom: 10 },
    filterBleed: { marginHorizontal: -20 },
    filters: { gap: 8, paddingBottom: 12, paddingHorizontal: 20 },
    filter: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 36, borderRadius: 18, backgroundColor: colors.surface2, borderWidth: 1, borderColor: 'transparent' },
    filterOn: { backgroundColor: colors.surface, borderColor: colors.text },
    filterDot: { width: 7, height: 7, borderRadius: 4 },
    filterText: { fontSize: 13, color: colors.muted },
    filterTextOn: { color: colors.text, fontWeight: semibold },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 60 },
    pressed: { opacity: 0.6 },
    rowText: { flex: 1, gap: 2 },
    name: { fontSize: 15, fontWeight: semibold, color: colors.text },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
    linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 56 },
    linkIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
    body: { fontSize: 13, lineHeight: 19, color: colors.text },
    skelRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    skelAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface2 },
    skelLine: { height: 10, borderRadius: 5, backgroundColor: colors.surface2, marginVertical: 3 },
    skelShort: { width: '34%' },
    skelDial: { width: 40, height: 40, borderRadius: 20, borderWidth: 4, borderColor: colors.surface2 },
    action: { marginTop: 10, alignSelf: 'flex-start' },
    emptyBox: { alignItems: 'center', gap: 8, paddingVertical: 6 },
    emptyTitle: { fontSize: 18, fontWeight: semibold, color: colors.text, marginTop: 2 },
    emptyBody: { fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: 'center', marginBottom: 6 },
    stretch: { alignSelf: 'stretch' },
    sheet: { gap: 12, paddingBottom: 8 },
    sheetTop: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    sheetFit: { fontSize: 24, fontWeight: semibold, color: colors.text, letterSpacing: -0.4 },
  });
