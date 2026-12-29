import { features } from '../../config/features';
import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { CompositeScreenProps } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { Bell, ChevronRight, TrendingUp } from 'lucide-react-native';
import { ElementRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Platform, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { hiddenRefreshIndicatorProps, OlgaRefreshIndicator } from '../../components/OlgaRefreshIndicator';
import { coreApi } from '../../api/core';
import type { Meeting } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { DateBlock } from '../../components/DateBlock';
import { VenuePicture } from '../../components/VenuePicture';
import { Place, placeKind, placesApi, placeWhere } from '../../api/places';
import { NetworkMark } from '../../components/NetworkMark';
import { AskOlgaIcon } from '../../components/ProductTabIcons';
import { countOrNull, formatCount } from '../../sci/score';
import { isUpdatingScores } from '../../sci/pendingScores';
import { useBackoffPoll } from '../../sci/useBackoffPoll';
import { useSciSummaryState } from '../../sci/useSciSummaryState';
import { SciRefreshStatus } from '../../components/sci/SciRefreshStatus';
import { TEAM_TOOLS } from '../../config/env';
import { usePullToRefresh, useTabContentBottom, useTopInset } from '../../components/Screen';
import { loadSetup, type SetupMarker } from '../../auth/setupProgress';
import { useAuth } from '../../context/AuthContext';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { useInvitations } from '../../context/InvitationsContext';
import { useNearby } from '../../context/NearbyContext';
import { HomeStackParamList, MainTabParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';
import { OlgaMark } from '../../components/OlgaMark';
import { initialsOf, unseenUpdates, UpdateRow, useUpdates, useUpdatesFeed } from './updates';
import { usePrefs } from '../../context/PrefsContext';

type Props = CompositeScreenProps<NativeStackScreenProps<HomeStackParamList, 'Home'>, BottomTabScreenProps<MainTabParamList>>;

// The greeting still follows local time, but the product reference uses the
// clean white app ground instead of the previous photographic hero.
type Period = 'morning' | 'noon' | 'evening' | 'night';
const PERIODS: Period[] = ['morning', 'noon', 'evening', 'night'];
// Shown after "Hey <name>," in the small header greeting once scrolled (the
// big greeting at rest stays plain, as Sree asked). Night says evening:
// "good night" reads as a goodbye.
// Morning 5-11, noon 11-16, evening 16-19, night after that.
function periodAt(hour: number): Period {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 16) return 'noon';
  if (hour >= 16 && hour < 19) return 'evening';
  return 'night';
}
// The fixed header under the status bar: the wordmark, large at rest and
// shrinking as the page scrolls.
const HEADER_H = 52;
const BRAND_SIZE = 19;
const BRAND_MIN_SCALE = 0.9;
// The Ask bar's band (bar + its padding).
const MIN_ASK_BAND = 66;
// The Updates tabs' height (pinned under the banner once they reach it).
// Side margin of the top section (header, greeting, Ask bar, prompts, card).
const SIDE = 20;
// How many updates Home shows before See all.
const HOME_UPDATES = 3;
// Android cannot pull the page past its top the way iOS can, so it gets a pull zone: an empty
// strip above the page that the finger scrolls into. Pull past PULL_TRIGGER and let go to refresh.
const PULL_ZONE = Platform.OS === 'android' ? 140 : 0;
const PULL_TRIGGER = 80;
// How long our own snap (scrollTo) takes; its scroll events are ignored meanwhile.
const SNAP_MS = 400;
const PULL_HOLD = 64;

// The wordmark, greeting and Ask Ol-ga bar give way to the updates as the
// member scrolls.
export function HomeScreen({ navigation }: Props) {
  const { name, memberId, startWorkSetup } = useAuth();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const paddingBottom = useTabContentBottom();
  const { height: screenHeight } = useWindowDimensions();
  const [askHeight, setAskHeight] = useState(0);
  const askBand = Math.max(MIN_ASK_BAND, askHeight + 12);
  // Shared, admin-managed list (soonest first): always the latest data.
  const { events, refresh: refreshEvents, refreshIfStale } = useEvents();
  const { pending: invitations, hasMore: moreInvitations } = useInvitations();
  // The Social Capital Index from Ol-ga (null until loaded).
  const { summary: sci, displayedSummary: displayedSci, acceptSummary: setSci } = useSciSummaryState(memberId);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  // Measured positions: how far down the page the Ask bar rests (the
  // greeting's height), where the tabs rest, and the wordmark's width (to
  // shrink it towards its left edge).
  const [askAt, setAskAt] = useState(160);
  const [brandWidth, setBrandWidth] = useState(80);
  const firstName = name?.trim().split(/\s+/)[0] ?? '';
  const now = Date.now();
  const today = new Date(now);
  // Team builds only: a long press on the wordmark tries the next time of day.
  const [tryPeriod, setTryPeriod] = useState<Period | null>(null);
  const period = tryPeriod ?? periodAt(today.getHours());
  const { requests: nearbyRequests, setMode: setGoLiveMode } = useNearby();

  // The Social Capital Index from Ol-ga (sci_count: accepted, Connected people
  // scoring 30 or more). A count the server doesn't send is shown as "–",
  // never allowed to crash the screen.
  const shownCount = countOrNull(displayedSci?.sci_count);
  // Ol-ga places (sample data until the places API is ready).
  const [places, setPlaces] = useState<Place[]>([]);
  useEffect(() => {
    if (!features.places) return;
    let live = true;
    placesApi.listPlaces().then(list => live && setPlaces(list)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const goalTarget = countOrNull(displayedSci?.goal?.goal_value);

  const { feed, notices, waitlistNotices, pendingMeetings, load: loadFeed } = useUpdatesFeed();
  const loadNetwork = useCallback(async () => {
    loadFeed();
    const page = await coreApi.getMeetings().catch(() => null);
    if (page) setMeetings(page.items);
    coreApi
      .getSciSummary()
      .then(setSci)
      .catch(() => undefined);
  }, [loadFeed, setSci]);

  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [draftFor, setDraftFor] = useState<string | null>(null);
  useEffect(() => {
    if (!memberId) return;
    let active = true;
    void loadSetup<SetupMarker>(memberId).then(saved => {
      if (active) setDraftFor(saved && !saved.contacts ? memberId : null);
    }).catch(() => undefined); // The server reminder still works if local storage is unavailable.
    return () => { active = false; };
  }, [memberId]);
  const showSetupReminder = dismissedFor !== memberId && sci?.intent_status === 'MISSING';
  const updatingSci = isUpdatingScores(memberId, sci);
  const { timedOut: sciSlow, refresh: restartSciPolling } = useBackoffPoll(async () => {
    const next = await coreApi.getSciSummary();
    const changed = next.as_of !== sci?.as_of || next.e_tag !== sci?.e_tag;
    setSci(next);
    if (isUpdatingScores(memberId, next)) return false;
    if (changed) loadFeed();
    return true;
  }, { enabled: !!memberId, slowDelayMs: 30000, settledDelayMs: 15000 });

  useFocusEffect(
    useCallback(() => {
      refreshIfStale();
      loadNetwork();
    }, [refreshIfStale, loadNetwork]),
  );

  // Coming back to the app: the Social Capital Index is looked at again first.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        coreApi
          .getSciSummary()
          .then(setSci)
          .catch(() => undefined);
      }
    });
    return () => sub.remove();
  }, [setSci]);


  async function refresh() {
    await Promise.all([refreshEvents(), loadNetwork()]);
  }
  const { refreshing, handleRefresh } = usePullToRefresh(refresh);

  // rawY is where the ScrollView really is. On Android the page rests PULL_ZONE below 0, so
  // scrollY (0 at rest, negative while pulled down) is what every animation below uses.
  const rawY = useRef(new Animated.Value(PULL_ZONE)).current;
  const scrollY = useMemo(
    () => rawY.interpolate({ inputRange: [0, 1], outputRange: [-PULL_ZONE, 1 - PULL_ZONE], extrapolate: 'extend' }),
    [rawY],
  );
  const scrollRef = useRef<ElementRef<typeof Animated.ScrollView>>(null);
  const offsetNow = useRef(PULL_ZONE);
  const settled = useRef(false);
  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: rawY } } }], {
        useNativeDriver: true,
        listener: PULL_ZONE ? (e: { nativeEvent: { contentOffset: { y: number } } }) => (offsetNow.current = e.nativeEvent.contentOffset.y) : undefined,
      }),
    [rawY],
  );
  // Android pull-to-refresh: when the page comes to rest in the pull zone, either refresh (pulled
  // far enough) and hold the zone open a little, or snap back to the top. One smooth move each
  // time: a release with a fling waits for the fling to end (moving during it makes the two
  // fight and crawl), and the scroll events our own move causes don't start another.
  const refreshingNow = useRef(false);
  refreshingNow.current = refreshing;
  const ownMoveUntil = useRef(0);
  const moveTo = useCallback((y: number) => {
    if (Math.abs(offsetNow.current - y) < 2) return;
    ownMoveUntil.current = Date.now() + SNAP_MS;
    scrollRef.current?.scrollTo({ y, animated: true });
  }, []);
  const settlePull = useCallback(() => {
    if (!PULL_ZONE || Date.now() < ownMoveUntil.current) return;
    const pulled = PULL_ZONE - offsetNow.current;
    if (pulled < 2) return;
    const hold = refreshingNow.current || pulled >= PULL_TRIGGER;
    if (hold && !refreshingNow.current) handleRefresh();
    moveTo(hold ? PULL_ZONE - PULL_HOLD : PULL_ZONE);
  }, [handleRefresh, moveTo]);
  const onReleased = useCallback(
    (e: { nativeEvent: { velocity?: { y: number } } }) => {
      // Still flinging: onMomentumScrollEnd settles it.
      if (Math.abs(e.nativeEvent.velocity?.y ?? 0) > 0.05) return;
      settlePull();
    },
    [settlePull],
  );
  useEffect(() => {
    if (!PULL_ZONE || refreshing) return;
    if (offsetNow.current < PULL_ZONE) moveTo(PULL_ZONE);
  }, [refreshing, moveTo]);
  // Start at rest, below the pull zone.
  const startAtRest = useCallback(() => {
    if (!PULL_ZONE || settled.current) return;
    settled.current = true;
    scrollRef.current?.scrollTo({ y: PULL_ZONE, animated: false });
  }, []);
  // The spinner in the pull zone fades in as you pull.
  const pullOpacity = scrollY.interpolate({ inputRange: [-PULL_TRIGGER, -10, 0], outputRange: [1, 0.2, 0], extrapolate: 'clamp' });
  const span = Math.max(1, askAt);
  const clamp = 'clamp' as const;
  // The wordmark shrinks towards its left edge.
  const brandScale = scrollY.interpolate({ inputRange: [0, span], outputRange: [1, BRAND_MIN_SCALE], extrapolate: clamp });
  const brandShift = scrollY.interpolate({
    inputRange: [0, span],
    outputRange: [0, (-brandWidth * (1 - BRAND_MIN_SCALE)) / 2],
    extrapolate: clamp,
  });
  // As it shrinks, the wordmark lifts a little and a small "Hey <name>,"
  // rises in beneath it.
  const brandLift = scrollY.interpolate({ inputRange: [0, span], outputRange: [0, -8], extrapolate: clamp });
  // The big greeting drifts up slower than the page and fades.
  const greetFade = scrollY.interpolate({ inputRange: [0, span * 0.75], outputRange: [1, 0], extrapolate: clamp });
  const greetShift = scrollY.interpolate({ inputRange: [0, span], outputRange: [0, span * 0.4], extrapolate: clamp });
  // The date under the avatar lifts as it fades (it sits in the fixed header).
  // The Ask bar moves with the page until it reaches the header, then stays.
  // Pulled down (scrollY below 0) it keeps following the page, so it is not left behind.
  const askY = scrollY.interpolate({ inputRange: [0, span], outputRange: [span, 0], extrapolateLeft: 'extend', extrapolateRight: clamp });
  // The banner behind the settled Ask bar fades in as the bar arrives.
  const bannerIn = scrollY.interpolate({ inputRange: [span * 0.35, span], outputRange: [0, 1], extrapolate: clamp });
  // The Social Capital card fades gently as it passes under the banner.
  const cardFade = scrollY.interpolate({ inputRange: [span - 20, span + 260], outputRange: [1, 0], extrapolate: clamp });
  const changesThisMonth = meetings.filter(m => {
    const at = new Date(m.last_activity_at);
    return at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth();
  }).length;
  const recentMeetings = [...meetings].sort((a, b) => new Date(b.last_activity_at).getTime() - new Date(a.last_activity_at).getTime());
  const recentMembers: Meeting[] = [];
  for (const meeting of recentMeetings) {
    if (recentMembers.some(member => member.member_id === meeting.member_id)) continue;
    recentMembers.push(meeting);
    if (recentMembers.length === 3) break;
  }

  const activeRegistration = events?.find((event) =>
    isRegistered(event) && new Date(event.starts_at).getTime() <= now && new Date(event.ends_at).getTime() > now
  );
  // The event on now already has the Happening now card, so Home's list skips it.
  const updates = useUpdates(meetings, feed, notices, waitlistNotices, pendingMeetings).filter(
    update => !activeRegistration || update.eventId !== activeRegistration.event_id,
  );
  // New since the member last opened Updates: the dot on the bell and the "N new".
  const { prefs } = usePrefs();
  const unseen = unseenUpdates(updates, prefs.seenUpdates).length;
  // Home shows the newest few; the bell and See all open them all.
  const shown = updates.slice(0, HOME_UPDATES);
  const weekEnd = new Date(now);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const weekEvents = (events ?? []).filter(event => {
    const start = new Date(event.starts_at).getTime();
    return start >= now && start < weekEnd.getTime();
  });
  const headerHeight = topInset + HEADER_H;
  const findMatches = () => {
    setGoLiveMode('anywhere');
    navigation.navigate('GoLiveTab', { screen: 'GoLive' });
  };
  const incomingNearby = nearbyRequests.find((request) => request.direction === 'in' && request.status === 'pending');
  const nextAction = activeRegistration ? {
    label: 'Happening now',
    title: activeRegistration.name,
    detail: 'View event details',
    open: () => navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: activeRegistration.event_id }, initial: false }),
  } : incomingNearby ? {
    label: 'Needs your response',
    title: 'Nearby Commit',
    detail: 'Review request',
    open: () => navigation.navigate('GoLiveTab', { screen: 'NearbyRequest', params: { requestId: incomingNearby.id } }),
  } : invitations.length ? {
    label: 'Needs your response',
    title: invitations.length === 1 ? '1 invitation' : `${invitations.length}${moreInvitations ? '+' : ''} invitations`,
    detail: 'Review invitations',
    open: () => navigation.navigate('ChatTab', { screen: 'ChatHome', params: { tab: 'commits' } }),
  } : { title: 'Find matches', open: findMatches, label: undefined, detail: undefined };
  return (
    <View style={styles.page}>
      <Animated.ScrollView
        ref={scrollRef}
        style={[styles.flex, { marginTop: headerHeight }]}
        contentContainerStyle={{ paddingBottom }}
        onScroll={onScroll}
        scrollEventThrottle={16}
        overScrollMode={PULL_ZONE ? 'never' : undefined}
        onContentSizeChange={startAtRest}
        onScrollBeginDrag={() => (ownMoveUntil.current = 0)}
        onScrollEndDrag={onReleased}
        onMomentumScrollEnd={settlePull}
        refreshControl={
          PULL_ZONE ? undefined : (
            <RefreshControl {...hiddenRefreshIndicatorProps} refreshing={refreshing} onRefresh={handleRefresh} />
          )
        }
      >
        {/* Android only: the pull zone, an empty strip above the page with the refresh spinner. */}
        {PULL_ZONE > 0 && (
          <View style={{ height: PULL_ZONE, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 14 }} pointerEvents="none">
            <Animated.View style={{ opacity: refreshing ? 1 : pullOpacity }}>
              <OlgaSpinner animating={refreshing} color={colors.muted} />
            </Animated.View>
          </View>
        )}
        <View style={styles.hero} onLayout={e => setAskAt(e.nativeEvent.layout.height)}>
          <Animated.View style={{ opacity: greetFade, transform: [{ translateY: greetShift }] }}>
            <Text style={styles.greeting} accessibilityRole="header">
              {period === 'morning' ? 'Good morning' : period === 'noon' ? 'Good afternoon' : 'Good evening'}, {firstName || 'there'}
            </Text>
          </Animated.View>
          <Pressable track="your_social_capital_index_sci"
            style={({ pressed }) => [styles.capital, pressed && styles.pressed]}
            onPress={() => navigation.navigate('NetworkTab', { screen: 'Sci' })}
            accessibilityRole="button"
            accessibilityLabel="Your Social Capital Index (SCI)"
          >
            <View style={styles.capitalRow}>
              <NetworkMark size={35} color={colors.onInk} />
              <View style={styles.flex} collapsable={false}>
                <Text style={styles.capitalTitle}>Social Capital Index™</Text>
                <View style={styles.countRow}>
                  <Text style={styles.count}>{shownCount === null ? '–' : formatCount(shownCount)}</Text>
                  {!!goalTarget && <Text style={styles.countLabel}>of {formatCount(goalTarget)}</Text>}
                </View>
                {!goalTarget && <Text style={styles.countLabel}>Qualifying connections</Text>}
                {(updatingSci || !!sci) && <SciRefreshStatus summary={sci} onSetup={sci?.intent_status === 'MISSING' ? undefined : () => navigation.navigate('Business', { setup: true })} updating={updatingSci} slow={sciSlow} onRetry={restartSciPolling} color={colors.onInk} />}
                {changesThisMonth > 0 && (
                  <View style={styles.delta}>
                    {/* Growth: an up-trend mark before the count. */}
                    <TrendingUp size={13} color={colors.liveFill} strokeWidth={2.4} />
                    <Text style={styles.deltaText}>{changesThisMonth} {changesThisMonth === 1 ? 'meeting' : 'meetings'} this month</Text>
                  </View>
                )}
              </View>
              {recentMembers.length > 0 && (
                <View style={styles.capitalPeople} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                  {recentMembers.map((member, index) => (
                    <View key={member.member_id} style={[styles.capitalAvatar, index > 0 && styles.capitalAvatarOverlap]}>
                      <Avatar memberId={member.member_id} initials={initialsOf(member.display_name)} size="sm" />
                    </View>
                  ))}
                </View>
              )}
            </View>
          </Pressable>
        </View>

        {/* Room for the Ask bar, which floats above the page (see below). */}
        <View style={{ height: askBand }} />

        {/* Prompts fade as they pass under the pinned Ask bar. */}
        <Animated.View style={[styles.body, { opacity: cardFade }]}>
          {memberId && (draftFor === memberId || showSetupReminder) && (
            <View style={{ paddingVertical: 12 }}>
              {showSetupReminder && <>
                <Text style={{ color: colors.ink, fontWeight: '600' }}>Complete your profile</Text>
                <Text style={{ color: colors.muted, marginVertical: 6 }}>Tell Ol-ga about your work and who you want to meet. You can pause and return anytime.</Text>
              </>}
              <View style={{ flexDirection: 'row', gap: 24 }}>
                <Pressable track="create_intent" accessibilityRole="button" hitSlop={8} onPress={startWorkSetup}>
                  <Text style={{ color: colors.accent }}>Continue setup</Text>
                </Pressable>
                {showSetupReminder && (
                  <Pressable track="dismiss_intent" accessibilityRole="button" hitSlop={8} onPress={() => setDismissedFor(memberId)}>
                    <Text style={{ color: colors.muted }}>Not now</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
          <Pressable track="home_next_action"
            style={({ pressed }) => [styles.nextAction, pressed && styles.pressed]}
            accessibilityRole="button"
            onPress={nextAction.open}
          >
            <View style={styles.flex}>
              {nextAction.label && <Text style={styles.nextLabel}>{nextAction.label}</Text>}
              <Text style={styles.nextTitle}>{nextAction.title}</Text>
              {nextAction.detail && <Text style={styles.nextLabel}>{nextAction.detail}</Text>}
            </View>
            <ChevronRight size={20} color={colors.accent} />
          </Pressable>

        </Animated.View>

        {/* The updates, on a white sheet. */}
        <View
          style={[styles.sheet, { minHeight: screenHeight - headerHeight - askBand }]}
        >
          <View style={styles.updatesHead}>
            <Text style={styles.h2}>
              Updates{unseen > 0 && <Text style={styles.newCount}>{`  ${unseen} new`}</Text>}
            </Text>
            {updates.length > HOME_UPDATES && (
              <Text style={styles.seeAll} onPress={() => navigation.navigate('Updates')} accessibilityRole="button" suppressHighlighting>
                See all
              </Text>
            )}
          </View>

          {shown.length > 0 && (
            <View style={styles.panel} collapsable={false}>
              {shown.map((u, i) => (
                <UpdateRow key={u.key} update={u} first={i === 0} />
              ))}
            </View>
          )}
          {shown.length === 0 && (
            <Text style={styles.empty}>New updates will appear here.</Text>
          )}
          {features.places && places.length > 0 && (
            <View style={styles.week}>
              <View style={styles.updatesHead}>
                <Text style={styles.h2}>Ol-ga places near you</Text>
                <Text
                  style={styles.seeAll}
                  onPress={() => navigation.navigate('EventsTab', { screen: 'Events', params: { section: 'places' } })}
                  accessibilityRole="button"
                  suppressHighlighting
                >
                  See all
                </Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.weekCards}>
                {places.map(p => (
                  <Pressable track="home_place_open"
                    key={p.place_id}
                    style={({ pressed }) => [styles.placeCard, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`${p.name}, ${placeKind(p)}, ${placeWhere(p)}`}
                    onPress={() => navigation.navigate('EventsTab', { screen: 'PlaceDetail', params: { placeId: p.place_id }, initial: false })}
                  >
                    <View>
                      <VenuePicture venueId={p.place_id} tones={p.tones} style={styles.placePic} />
                      {p.partner && (
                        <View style={styles.placeBadge}>
                          <Text style={styles.placeBadgeText}>Ol-ga partner</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.weekTitle} numberOfLines={1}>{p.name}</Text>
                    <Text style={styles.weekSub} numberOfLines={1}>{placeKind(p)}</Text>
                    {!!placeWhere(p) && <Text style={styles.weekSub} numberOfLines={1}>{placeWhere(p)}</Text>}
                    {p.members_here > 0 ? (
                      <Text style={styles.weekFit}>● {p.members_here} {p.members_here === 1 ? 'member' : 'members'} here</Text>
                    ) : (
                      <Text style={styles.weekSub} numberOfLines={1}>{p.tagline}</Text>
                    )}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
          {weekEvents.length > 0 && (
            <View style={styles.week}>
              <View style={styles.updatesHead}>
                <Text style={styles.h2}>This week for you</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.weekCards}>
                {weekEvents.map(event => (
                  <Pressable track="home_event_open"
                    key={event.event_id}
                    style={styles.weekCard}
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: event.event_id }, initial: false })}
                  >
                    <DateBlock iso={event.starts_at} size="sm" ink />
                    <View style={styles.flex}>
                      <Text style={styles.weekTitle} numberOfLines={2}>{event.name}</Text>
                      {!!event.venue && <Text style={styles.weekSub} numberOfLines={1}>{event.venue}</Text>}
                      {typeof event.attendee_count === 'number' && event.attendee_count > 0 && (
                        <Text style={styles.weekFit}>{event.attendee_count} going</Text>
                      )}
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      </Animated.ScrollView>

      {/* Above the page: the header, the banner, the Ask bar and the pinned
          tabs. Touches elsewhere fall through to the page. */}
      <View style={styles.overlay} pointerEvents="box-none">
        <Animated.View
          style={[styles.banner, { top: headerHeight, height: askBand, opacity: bannerIn }]}
          pointerEvents="none"
        />

        <View style={[styles.header, { height: headerHeight, paddingTop: topInset }]} pointerEvents="box-none">
          <Pressable track="home_period"
            disabled={!TEAM_TOOLS}
            onLongPress={() => setTryPeriod(PERIODS[(PERIODS.indexOf(period) + 1) % PERIODS.length])}
            accessibilityElementsHidden
          >
            <Animated.View
              style={[styles.brandGroup, { transform: [{ translateX: brandShift }, { translateY: brandLift }, { scale: brandScale }] }]}
              onLayout={e => setBrandWidth(e.nativeEvent.layout.width)}
            >
              <OlgaMark size={26} />
              <Text style={styles.brand}>Ol-ga</Text>
            </Animated.View>
          </Pressable>
          <View style={styles.me}>
            <Pressable track="home_notifications"
              style={styles.headerAction}
              onPress={() => navigation.navigate('Updates')}
              accessibilityRole="button"
              accessibilityLabel={unseen > 0 ? `Updates, ${unseen} new` : 'Updates'}
            >
              <Bell size={22} color={colors.text} strokeWidth={2} />
              {unseen > 0 && <View style={[styles.bellDot, { borderColor: colors.bg }]} />}
            </Pressable>
            <Pressable track="your_account" onPress={() => navigation.navigate('Profile')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Your account">
              <Avatar own initials={(firstName || '?').slice(0, 1).toUpperCase()} size="sm" dark />
            </Pressable>
          </View>
        </View>

        <Animated.View style={[styles.askWrap, { height: askBand, top: headerHeight, transform: [{ translateY: askY }] }]} pointerEvents="box-none">
          <Pressable track="ask_ol_ga_who_can_help"
            onPress={() => navigation.navigate('OlgaAgent')}
            accessibilityRole="button"
            accessibilityLabel="Ask Ol-ga who can help"
            accessibilityHint="Opens the Ol-ga preview"
            onLayout={(event) => setAskHeight(event.nativeEvent.layout.height)}
            style={({ pressed }) => [styles.ask, pressed && styles.pressed]}
          >
            <AskOlgaIcon color={colors.accent} />
            <Text style={styles.askText}>Ask Ol-ga who can help</Text>
          </Pressable>
        </Animated.View>
      </View>

      {PULL_ZONE === 0 && <OlgaRefreshIndicator refreshing={refreshing} top={headerHeight} />}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    page: { flex: 1, backgroundColor: colors.bg },
    overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    banner: { position: 'absolute', left: 0, right: 0, backgroundColor: colors.bg },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: SIDE },
    brand: { fontFamily: fonts.headingBold, fontSize: BRAND_SIZE, fontWeight: semibold, letterSpacing: -0.6, color: colors.text },
    brandGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    hero: { paddingHorizontal: SIDE, paddingTop: 2, paddingBottom: 2 },
    me: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    headerAction: { width: touchTarget, height: touchTarget, alignItems: 'center', justifyContent: 'center' },
    // X-style dot on the bell's top right.
    bellDot: { position: 'absolute', top: 9, right: 10, width: 10, height: 10, borderRadius: 5, borderWidth: 2, backgroundColor: '#1D9BF0' },
    greeting: { fontFamily: fonts.headingBold, fontSize: typeSize.title, lineHeight: 34, fontWeight: semibold, letterSpacing: -1, color: colors.text },
    askWrap: { position: 'absolute', left: 0, right: 0, paddingHorizontal: SIDE, justifyContent: 'center' },
    ask: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 46,
      paddingVertical: 7,
      paddingHorizontal: 14,
      borderRadius: radius.sm,
      backgroundColor: colors.surface,
      borderWidth: 1.5,
      borderColor: colors.accent,
    },
    askText: { flexShrink: 1, fontSize: typeSize.body, color: colors.muted },
    body: { paddingHorizontal: SIDE, paddingTop: 0, paddingBottom: 12, gap: 10 },
    nextAction: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: touchTarget, padding: 14, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
    nextTitle: { fontSize: 15, color: colors.text, fontWeight: semibold, flexShrink: 1 },
    nextLabel: { fontSize: typeSize.supporting, color: colors.muted },
    // A quiet line, not a call to action: no box, small muted text.
    setup: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 22, alignSelf: 'flex-start' },
    // No font padding and a fixed line height, so the chevron sits on the text's centre.
    setupText: { fontSize: 13, lineHeight: 16, includeFontPadding: false, textAlignVertical: 'center', color: colors.muted },
    capital: {
      backgroundColor: colors.ink,
      marginTop: 10,
      overflow: 'hidden',
      borderRadius: radius.md,
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    capitalTitle: { fontSize: 12, fontWeight: semibold, color: colors.onInk },
    capitalRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    capitalPeople: { flexDirection: 'row', alignItems: 'center' },
    capitalAvatar: { borderWidth: 2, borderRadius: 999, borderColor: colors.ink },
    capitalAvatarOverlap: { marginLeft: -12 },
    countRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' },
    count: { fontFamily: fonts.headingBold, fontSize: 23, lineHeight: 29, fontWeight: semibold, color: colors.onInk },
    delta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
    deltaText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.liveFill },
    countLabel: { fontSize: 13, color: colors.onInk },
    bands: { fontSize: 11.5, color: colors.onInk, marginTop: 4 },
    pressed: { opacity: 0.85 },
    // The updates' white sheet: rounded top.
    sheet: { backgroundColor: colors.bg, paddingTop: 6 },
    panel: { marginHorizontal: SIDE },
    week: { marginTop: 14, gap: 8 },
    newCount: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: '#1D9BF0' },
    seeAll: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
    weekTitle: { fontFamily: fonts.bodyBold, fontSize: 13.5, lineHeight: 18, fontWeight: semibold, color: colors.text },
    weekSub: { fontSize: 12, color: colors.muted, marginTop: 1 },
    weekFit: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive, marginTop: 3 },
    placeCard: { width: 168, gap: 1 },
    placePic: { width: 168, height: 100, borderRadius: 12, marginBottom: 6 },
    placeBadge: { position: 'absolute', left: 8, top: 8, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: '#FFFFFF' },
    placeBadgeText: { fontFamily: fonts.bodyBold, fontSize: 10, fontWeight: semibold, color: '#0F1419' },
    weekCards: { paddingHorizontal: SIDE, gap: 10 },
    weekCard: { width: 232, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, backgroundColor: colors.bg },
    updatesHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, paddingHorizontal: 20 },
    h2: { fontFamily: fonts.bodyBold, fontSize: 17, fontWeight: semibold, color: colors.text },
    empty: { fontSize: 13, color: colors.muted, paddingHorizontal: 20, paddingVertical: 18 },
  });
