import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ArrowLeft, Briefcase, Check, ChevronRight, UserPlus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../../api/core';
import type { SciContact, SciReachOut, SciSummary } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { Screen } from '../../components/Screen';
import { Reveal, RevealProvider } from '../../components/sci/Reveal';
import { SciBandBar } from '../../components/sci/SciBandBar';
import { SciHeroRing } from '../../components/sci/SciHeroRing';
import { SciFitCurve } from '../../components/sci/SciFitCurve';
import { SciGrowthChart } from '../../components/sci/SciGrowthChart';
import { PressScale } from '../../components/sci/PressScale';
import { SciPeopleList, SciPersonSheet } from '../../components/sci/SciPerson';
import { useReduceMotion } from '../../components/sci/useReduceMotion';
import { HomeStackParamList } from '../../navigation/types';
import { connectionProblem, GENERIC_PROBLEM, safeLogLine } from '../../sci/problems';
import {
  countOrNull,
  displayScore,
  formatCount,
  humanize,
  isHistory,
  isRecalculating,
  reachOutName,
  refreshFirstPage,
} from '../../sci/score';
import { useBackoffPoll } from '../../sci/useBackoffPoll';
import { useBusiness } from '../../sci/useBusiness';
import { QuickInviteState, useQuickInvite } from '../../sci/useQuickInvite';
import { BandKey, bandParts, goalView, initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'Sci'>;

// "Reach out" starts with three people; "See more" follows the server's cursor.
const REACH_OUT_FIRST = 3;
const BAND_NAME: Record<BandKey, string> = { NETWORK: 'Network', WAITLIST: 'Waitlist', REPOSITORY: 'Repository' };

// The page shows the best few; everyone else is on the People page.
const PREVIEW = 5;

// The member's Social Capital Index, picture first: the index in a ring that
// fills towards their goal, a curve of how well everyone fits with the
// bands under it, the people one step away, the index over time, and the
// best fits (everyone is on the People page). Every number
// is the server's. Scoring runs in the background, so the last numbers stay
// on screen while they are recalculated.
export function SciScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const [focusKey, setFocusKey] = useState(0);
  const { business } = useBusiness(focusKey);
  const { inviteState, invite: quickInvite, canShareAgain, shareAgain } = useQuickInvite(business?.venture_id ?? route.params?.ventureId);
  const ventureId = business?.venture_id ?? route.params?.ventureId ?? '';
  const [summary, setSummary] = useState<SciSummary | null>(null);
  const [items, setItems] = useState<SciContact[]>([]);
  const [reach, setReach] = useState<SciReachOut[]>([]);
  const [reachCursor, setReachCursor] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  const [person, setPerson] = useState<SciContact | null>(null);
  // The band picked under the fit graph (highlights it on the graph).
  const [focusBand, setFocusBand] = useState<BandKey | null>(null);
  const [scrollY, setScrollY] = useState<Animated.Value | null>(null);
  const itemsRef = useRef<SciContact[]>([]);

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
  // One tap from a row or the person sheet: invite and share the link, then
  // read the lists again so they show the person as Invited.
  const inviteOne = async (linkId: string) => {
    await quickInvite(linkId);
    loadAll();
  };
  const inviteFromSheet = () => {
    if (person) inviteOne(person.link_id);
  };
  const openBusiness = () => navigation.navigate('Business');
  // A band's total, from the summary (Network = in the index + one step away).
  const bandTotal = (b: BandKey): number | null => {
    if (!summary) return null;
    if (b === 'NETWORK') {
      const a = countOrNull(summary.sci_count);
      const p = countOrNull(summary.potential_count);
      return a === null && p === null ? null : (a ?? 0) + (p ?? 0);
    }
    return countOrNull(b === 'WAITLIST' ? summary.waitlist_count : summary.repository_count);
  };
  const openPeople = (band?: BandKey) => navigation.navigate('SciPeople', { band, ventureId: ventureId || undefined });

  const sciCount = countOrNull(summary?.sci_count);
  const potential = countOrNull(summary?.potential_count);
  const total = countOrNull(summary?.total_contact_count) ?? items.length;
  const goal = goalView(summary?.goal, sciCount);
  const change = countOrNull(summary?.month_change);
  const active = items.filter((c) => !isHistory(c));
  // The five best fits, by the server's score.
  const top = [...active].sort((a, b) => (displayScore(b.score) ?? -1) - (displayScore(a.score) ?? -1)).slice(0, PREVIEW);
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
            asOf={summary?.as_of}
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
              <SciGrowthChart refreshKey={focusKey} />
            </Card>
          </Reveal>
        )}

        {!empty && summary && (
          <Reveal>
            <Card>
              <SectionHead title="Where everyone sits" hint="How well the people you know fit your business" styles={styles} />
              {active.length > 0 && (
                <View style={styles.gap}>
                  <SciFitCurve contacts={items} focus={focusBand} focusCount={focusBand ? bandTotal(focusBand) : null} />
                </View>
              )}
              <View style={styles.gap}>
                <SciBandBar parts={bandParts(summary)} selected={focusBand} onSelect={setFocusBand} hideTrack={active.length > 0} />
              </View>
              {focusBand && (
                <PressScale
                  onPress={() => openPeople(focusBand)}
                  style={styles.seeAll}
                  accessibilityRole="button"
                  accessibilityLabel={`See the ${formatCount(bandTotal(focusBand) ?? 0)} ${BAND_NAME[focusBand]} people`}
                >
                  <Text style={styles.seeAllText}>
                    See {formatCount(bandTotal(focusBand) ?? 0)} {BAND_NAME[focusBand]} {bandTotal(focusBand) === 1 ? 'person' : 'people'}
                  </Text>
                  <ChevronRight size={18} color={colors.accent} />
                </PressScale>
              )}
            </Card>
          </Reveal>
        )}

        {!empty && (!!potential || reach.length > 0) && (
          <Reveal>
            <Card>
              <View style={styles.stepHead}>
                <View style={styles.rowText}>
                  <Text style={styles.cardTitle}>{potential ? 'One step away' : 'Reach out first'}</Text>
                  <Text style={styles.cardSub}>
                    {potential ? 'They fit your business and count the moment they join or connect.' : 'The people most worth a message right now.'}
                  </Text>
                </View>
                {!!potential && (
                  <View style={styles.countBadge} accessibilityLabel={`${formatCount(potential)} people`}>
                    <Text style={styles.countBadgeText}>{formatCount(potential)}</Text>
                  </View>
                )}
              </View>
              {reach.length > 0 && (
                <View style={styles.reach}>
                  {reach.map((r, i) => {
                    const c = items.find((x) => x.link_id === r.link_id);
                    const label = reachOutName(r, items);
                    return (
                      <View key={r.recommendation_id}>
                        {i > 0 && <View style={styles.rule} />}
                        <PressScale
                          onPress={() => c && setPerson(c)}
                          disabled={!c}
                          scaleTo={0.98}
                          style={styles.reachRow}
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
                          <ReachAction
                            c={c}
                            state={inviteState[r.link_id]}
                            onInvite={() => inviteOne(r.link_id)}
                            onShareAgain={canShareAgain(r.link_id) ? () => shareAgain(r.link_id) : undefined}
                            name={label}
                            styles={styles}
                            colors={colors}
                          />
                        </PressScale>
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
              <Button label="Invite more people" variant="secondary" onPress={invite} style={styles.cta} />
            </Card>
          </Reveal>
        )}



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
            <Card>
              <View style={styles.peopleHead}>
                <SectionHead title="Best fits" hint="The people who fit your business best" styles={styles} />
              </View>
              <SciPeopleList people={top} onPress={setPerson} />
              <PressScale
                onPress={() => openPeople()}
                style={styles.seeAll}
                accessibilityRole="button"
                accessibilityLabel={`See all ${formatCount(active.length)} people`}
              >
                <Text style={styles.seeAllText}>See all {formatCount(active.length)} people</Text>
                <ChevronRight size={18} color={colors.accent} />
              </PressScale>
            </Card>
          </Reveal>
        )}

        {items.length > 0 && (
          <Reveal>
            <Card>
              <PressScale onPress={openBusiness} scaleTo={0.98} style={styles.linkRow} accessibilityRole="button">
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
              </PressScale>
              <View style={styles.rule} />
              <PressScale onPress={invite} scaleTo={0.98} style={styles.linkRow} accessibilityRole="button">
                <View style={styles.linkIcon}>
                  <UserPlus size={18} color={colors.text} strokeWidth={1.8} />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.reachName}>Invite more people</Text>
                  <Text style={styles.sub}>From your phone's contacts</Text>
                </View>
                <ChevronRight size={18} color={colors.muted} />
              </PressScale>
            </Card>
          </Reveal>
        )}
      </RevealProvider>

      <SciPersonSheet person={person} onClose={() => setPerson(null)} onInvite={inviteFromSheet} inviteState={person ? inviteState[person.link_id] : undefined} />
    </Screen>
  );
}

type Styles = ReturnType<typeof makeStyles>;

// What a "Reach out first" row offers, from where the relationship stands:
// Invite for someone not on Ol-ga yet, otherwise a quiet status.
function ReachAction({
  c,
  state,
  onInvite,
  onShareAgain,
  name,
  styles,
  colors,
}: {
  c: SciContact | undefined;
  state: QuickInviteState | undefined;
  onInvite: () => void;
  onShareAgain?: () => void;
  name: string;
  styles: Styles;
  colors: ThemeColors;
}) {
  const life = c?.lifecycle_state;
  if ((state === 'sent' || life === 'INVITED') && onShareAgain) {
    return (
      <PressScale onPress={onShareAgain} hitSlop={8} style={styles.reachStatus} accessibilityRole="button" accessibilityLabel={`${name} is invited. Share the link again`}>
        <Check size={14} color={colors.positive} strokeWidth={2.6} />
        <Text style={styles.reachStatusText}>Invited · </Text>
        <Text style={styles.shareAgain}>Share</Text>
      </PressScale>
    );
  }
  if (state === 'sent' || life === 'INVITED') {
    return (
      <View style={styles.reachStatus} accessibilityLabel={`${name} is invited`}>
        <Check size={14} color={colors.positive} strokeWidth={2.6} />
        <Text style={styles.reachStatusText}>Invited</Text>
      </View>
    );
  }
  if (life === 'ESTIMATED' || state === 'sending') {
    return (
      <PressScale
        onPress={onInvite}
        disabled={state === 'sending'}
        style={[styles.inviteBtn, state === 'sending' && styles.inviteBusy]}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`Invite ${name} to Ol-ga`}
        accessibilityState={{ busy: state === 'sending' }}
      >
        {state === 'sending' ? <ActivityIndicator size="small" color={colors.onBrand} /> : <Text style={styles.inviteText}>Invite</Text>}
      </PressScale>
    );
  }
  if (life === 'JOINED' || life === 'REQUEST_PENDING') {
    return <Text style={styles.reachStatusText}>{life === 'JOINED' ? 'On Ol-ga' : 'Pending'}</Text>;
  }
  return c ? <ChevronRight size={18} color={colors.muted} /> : null;
}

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

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    sub: { fontSize: 12, color: colors.muted },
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
    cardTitle: { fontSize: 17, fontWeight: semibold, color: colors.text, letterSpacing: -0.2 },
    cardSub: { fontSize: 13, lineHeight: 18, color: colors.muted, marginTop: 3 },
    gap: { marginTop: 16 },
    stepHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    countBadge: { minWidth: 36, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: colors.positiveSoft, alignItems: 'center', justifyContent: 'center' },
    countBadgeText: { fontSize: 14, fontWeight: semibold, color: colors.positive, fontVariant: ['tabular-nums'] },
    reach: { marginTop: 12 },
    reachRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 48 },
    inviteBtn: { minWidth: 76, height: 34, paddingHorizontal: 16, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
    inviteBusy: { opacity: 0.8 },
    inviteText: { fontSize: 13, fontWeight: semibold, color: colors.onBrand },
    reachStatus: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    reachStatusText: { fontSize: 13, color: colors.muted },
    shareAgain: { fontSize: 13, fontWeight: semibold, color: colors.accent },
    reachName: { fontSize: 15, fontWeight: semibold, color: colors.text },
    cta: { marginTop: 14 },
    pressed: { opacity: 0.6 },
    rowText: { flex: 1, gap: 2 },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
    peopleHead: { marginBottom: 4 },
    seeAll: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 6, paddingTop: 12, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    seeAllText: { fontSize: 14, fontWeight: semibold, color: colors.accent },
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
  });
