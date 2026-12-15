import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { CompositeScreenProps } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { Bell, Check, ChevronRight, SlidersHorizontal, Ticket, TrendingUp } from 'lucide-react-native';
import { ElementRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Platform, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { hiddenRefreshIndicatorProps, OlgaRefreshIndicator } from '../../components/OlgaRefreshIndicator';
import { coreApi } from '../../api/core';
import type { Meeting, SciSummary } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { DateBlock } from '../../components/DateBlock';
import { NetworkMark } from '../../components/NetworkMark';
import { AskOlgaIcon } from '../../components/ProductTabIcons';
import { countOrNull, formatCount, isRecalculating } from '../../sci/score';
import { GoLiveMark } from '../../components/GoLiveMark';
import { TEAM_TOOLS } from '../../config/env';
import { usePullToRefresh, useTabContentBottom, useTopInset } from '../../components/Screen';
import { SlidingUnderline } from '../../components/SlidingUnderline';
import { useAuth } from '../../context/AuthContext';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { useInvitations } from '../../context/InvitationsContext';
import { useNearby } from '../../context/NearbyContext';
import { TipKey, usePrefs } from '../../context/PrefsContext';
import { HomeStackParamList, MainTabParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';
import { OlgaMark } from '../../components/OlgaMark';
import { showDialog } from '../../components/DialogHost';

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
const TABS_H = 39;
// Side margin of the top section (header, greeting, Ask bar, prompts, card).
const SIDE = 20;
// Android cannot pull the page past its top the way iOS can, so it gets a pull zone: an empty
// strip above the page that the finger scrolls into. Pull past PULL_TRIGGER and let go to refresh.
const PULL_ZONE = Platform.OS === 'android' ? 140 : 0;
const PULL_TRIGGER = 80;
// How long our own snap (scrollTo) takes; its scroll events are ignored meanwhile.
const SNAP_MS = 400;
const PULL_HOLD = 64;

// Each tip disappears once the member does the action (not on tap) and never
// returns. "Confirm you met" is amber: an outcome state.
const TIPS: { key: TipKey; title: string; body: string }[] = [
  {
    key: 'wentLive',
    title: 'Go Live when you arrive.',
    body: 'Check in if your event requires it. Press and hold Go Live to appear in event matches.',
  },
  { key: 'savedFilter', title: 'Set who you want to meet.', body: 'Use filters to choose which matches you see and which requests you receive.' },
  { key: 'confirmedMeeting', title: 'Confirm you met.', body: 'The morning after, two taps. Only meetings you both confirm count.' },
];

type Kind = 'network' | 'event' | 'tip';
type Filter = 'all' | Kind;
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'network', label: 'Network' },
  { key: 'event', label: 'Events' },
  { key: 'tip', label: 'Tips' },
];

type Update = {
  key: string;
  kind: Kind;
  meta: string;
  title: string; // shown bold, then the body
  body: string;
  icon: React.ReactNode;
  onPress?: () => void;
  // Buttons under the text (e.g. "Not yet" / "Yes, we met").
  actions?: { label: string; track: string; primary?: boolean; onPress: () => void }[];
};

// Ask "Did you meet…?" an hour after the connection was last active, for at
// most this many people at a time.
const ASK_AFTER_MS = 3600 * 1000;
const MAX_ASKS = 2;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function meetingDay(iso: string, now: number): string {
  const d = new Date(iso);
  const day = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
  const diff = day(now) - day(d.getTime());
  if (diff <= 0) return ' today';
  if (diff === 1) return ' yesterday';
  if (diff < 7) return ` on ${WEEKDAYS[d.getDay()]}`;
  return ` on ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}


const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function initialsOf(name: string | undefined) {
  const parts = (name ?? '').trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '')).toUpperCase() || '?';
}

// "2h", "3d", then a short date.
function ago(iso: string, now: number) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return `${Math.round(minutes / (24 * 60))}d`;
  const date = new Date(then);
  return `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`;
}

function eventDay(iso: string, now: number) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === new Date(now).toDateString()) return 'Today';
  return `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`;
}

// The wordmark, greeting and Ask Ol-ga bar give way to the pinned updates
// tabs as the member scrolls.
export function HomeScreen({ navigation }: Props) {
  const { name } = useAuth();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const paddingBottom = useTabContentBottom();
  const { height: screenHeight } = useWindowDimensions();
  const [askHeight, setAskHeight] = useState(0);
  const askBand = Math.max(MIN_ASK_BAND, askHeight + 12);
  const { prefs, snoozeMeeting } = usePrefs();
  // Shared, admin-managed list (soonest first): always the latest data.
  const { events, refresh: refreshEvents, refreshIfStale } = useEvents();
  const { pending: invitations } = useInvitations();
  // The Social Capital Index from Ol-ga (null until loaded).
  const [sci, setSci] = useState<SciSummary | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  // Measured positions: how far down the page the Ask bar rests (the
  // greeting's height), where the tabs rest, and the wordmark's width (to
  // shrink it towards its left edge).
  const [askAt, setAskAt] = useState(160);
  const [sheetAt, setSheetAt] = useState(800);
  const [tabsInSheet, setTabsInSheet] = useState(50);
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
  const shownCount = countOrNull(sci?.sci_count);
  const goalTarget = countOrNull(sci?.goal?.goal_value);

  const loadNetwork = useCallback(async () => {
    const page = await coreApi.getMeetings().catch(() => null);
    if (page) setMeetings(page.items);
    coreApi
      .getSciSummary()
      .then(setSci)
      .catch(() => undefined);
  }, []);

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
  }, []);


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
  // The tabs move with the page until they reach the banner, then pin there.
  const tabsAt = sheetAt + tabsInSheet - PULL_ZONE;
  const tabsTravel = Math.max(1, tabsAt - askBand);
  // Pulled down (scrollY below 0) they keep following the page too.
  const tabsY = scrollY.interpolate({ inputRange: [0, tabsTravel], outputRange: [tabsAt, askBand], extrapolateLeft: 'extend', extrapolateRight: clamp });

  function tipIcon(key: TipKey) {
    if (key === 'wentLive') return <GoLiveMark size={20} color={colors.accent} />;
    if (key === 'savedFilter') return <SlidersHorizontal size={18} color={colors.accent} />;
    return <Check size={18} color={colors.accent} strokeWidth={2.4} />;
  }

  function openTip(key: TipKey) {
    if (key === 'wentLive') navigation.navigate('GoLiveTab', { screen: 'GoLive' });
    if (key === 'savedFilter') navigation.navigate('GoLiveTab', { screen: 'Filters' });
  }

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

  // Commits made over Bluetooth with people nearby, newest first.
  const nearbyUpdates = nearbyRequests
    .filter(r => (r.direction === 'in' && r.status !== 'declined') || (r.direction === 'out' && r.status === 'accepted'))
    .map(r => {
      const at = r.respondedAt ?? r.createdAt;
      const connected = r.status === 'accepted';
      const update: Update = {
        key: `nearby-${r.id}`,
        kind: 'network',
        meta: ['Nearby', ago(new Date(at).toISOString(), now)].filter(Boolean).join(' · '),
        title: connected ? r.peerName || r.peer.h : r.peer.h,
        body: connected ? 'You met nearby.' : 'Wants to meet you nearby.',
        icon: <Text style={styles.initials}>{r.peer.i}</Text>,
        onPress: () => navigation.navigate('GoLiveTab', { screen: 'NearbyRequest', params: { requestId: r.id } }),
      };
      return { at, update };
    })
    .sort((a, b) => b.at - a.at)
    .map(x => x.update);

  // People to ask "Did you meet…?": not answered yet, not put off, and quiet
  // for an hour. One card per person, newest first.
  const askMeetings: Meeting[] = [];
  for (const m of recentMeetings) {
    const answer = prefs.meetings[m.member_id];
    if (answer?.answeredAt || (answer?.snoozedUntil ?? 0) > now) continue;
    if (now - new Date(m.last_activity_at).getTime() < ASK_AFTER_MS) continue;
    if (askMeetings.some(a => a.member_id === m.member_id)) continue;
    askMeetings.push(m);
    if (askMeetings.length === MAX_ASKS) break;
  }
  const asking = new Set(askMeetings.map(m => m.member_id));
  const confirmUpdates = askMeetings.map((m): Update => {
    const who = m.display_name ?? 'your contact';
    const first = who.split(' ')[0] || who;
    return {
      key: `confirm-${m.member_id}`,
      kind: 'network',
      meta: 'Confirm',
      title: `Did you meet ${first}${meetingDay(m.last_activity_at, now)}?`,
      body: 'Confirmed meetings move people inward',
      icon: <Avatar memberId={m.member_id} initials={m.display_name ? initialsOf(m.display_name) : '?'} size="md" />,
      actions: [
        { label: 'Not yet', track: 'home_meeting_not_yet', onPress: () => snoozeMeeting(m.member_id) },
        {
          label: 'Yes, we met',
          track: 'home_meeting_yes',
          primary: true,
          onPress: () => navigation.navigate('MeetingOutcome', { memberId: m.member_id, name: who, occurredAt: m.last_activity_at }),
        },
      ],
    };
  });

  const updates: Update[] = [
    ...confirmUpdates,
    ...nearbyUpdates,
    ...recentMeetings
      .filter(m => !asking.has(m.member_id))
      .map((m): Update => {
        const who = m.display_name ?? 'A new contact';
        return {
          key: `network-${m.conversation_id}`,
          kind: 'network',
          meta: ['Network', ago(m.last_activity_at, now)].filter(Boolean).join(' · '),
          title: who,
          body: m.headline || 'In your network',
          icon: <Avatar memberId={m.member_id} initials={m.display_name ? initialsOf(m.display_name) : '?'} size="md" />,
          onPress: () => navigation.navigate('MemberProfile', { memberId: m.member_id, name: m.display_name, headline: m.headline }),
        };
      }),
    ...(events ?? [])
      .filter(e => new Date(e.ends_at).getTime() > now)
      .map((e): Update => {
        const started = new Date(e.starts_at).getTime() <= now;
        const attending = typeof e.attendee_count === 'number' ? `${e.attendee_count.toLocaleString('en-US')} attending` : '';
        return {
          key: `event-${e.event_id}`,
          kind: 'event',
          meta: ['Event', eventDay(e.starts_at, now)].filter(Boolean).join(' · '),
          title: e.name,
          body: [e.venue, started ? 'Happening now' : '', isRegistered(e) ? 'Registered' : 'Open for registration', attending.trim()].filter(Boolean).join(' · '),
          icon: <Ticket size={18} color={colors.accent} />,
          onPress: () => navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: e.event_id }, initial: false }),
        };
      }),
    ...TIPS.filter(t => !prefs.tipsDone[t.key]).map(
      (t): Update => ({
        key: `tip-${t.key}`,
        kind: 'tip',
        meta: 'Tip',
        title: t.title,
        body: t.body,
        icon: tipIcon(t.key),
        onPress: t.key === 'confirmedMeeting' ? undefined : () => openTip(t.key),
      }),
    ),
  ];
  const shown = filter === 'all' ? updates : updates.filter(u => u.kind === filter);
  const weekEnd = new Date(now);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const weekEvents = (events ?? []).filter(event => {
    const start = new Date(event.starts_at).getTime();
    return start >= now && start < weekEnd.getTime();
  });
  const headerHeight = topInset + HEADER_H;
  const activeRegistration = events?.find((event) =>
    isRegistered(event) && new Date(event.starts_at).getTime() <= now && new Date(event.ends_at).getTime() > now
  );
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
    title: invitations.length === 1 ? '1 invitation' : `${invitations.length} invitations`,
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
                <Text style={styles.capitalTitle}>Social Capital Index</Text>
                <View style={styles.countRow}>
                  <Text style={styles.count}>{shownCount === null ? '–' : formatCount(shownCount)}</Text>
                  {!!goalTarget && <Text style={styles.countLabel}>of {formatCount(goalTarget)}</Text>}
                </View>
                {!goalTarget && <Text style={styles.countLabel}>Qualifying connections</Text>}
                {sci && isRecalculating(sci) && <Text style={styles.bands}>Updating your scores…</Text>}
                {changesThisMonth > 0 && (
                  <View style={styles.delta}>
                    {/* Growth: an up-trend mark before the count. */}
                    <TrendingUp size={14} color={colors.positive} strokeWidth={2.4} />
                    <Text style={styles.deltaText}>
                      +{changesThisMonth} network {changesThisMonth === 1 ? 'change' : 'changes'} this month
                    </Text>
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

          <Pressable track="home_complete_profile"
            onPress={() => navigation.navigate('ProfileSetup')}
            accessibilityRole="button"
            hitSlop={8}
            style={({ pressed }) => [styles.setup, pressed && styles.pressed]}
          >
            <Text style={styles.setupText}>Let me help you with your introduction</Text>
            <ChevronRight size={15} color={colors.muted} />
          </Pressable>
        </Animated.View>

        {/* The updates, on a white sheet. */}
        <View
          style={[styles.sheet, { minHeight: screenHeight - headerHeight - askBand }]}
          onLayout={e => setSheetAt(e.nativeEvent.layout.y)}
        >
          <View style={styles.updatesHead}>
            <Text style={styles.h2}>Updates</Text>
          </View>
          {/* Room for the tabs, which float above the page (see below). */}
          <View style={{ height: TABS_H }} onLayout={e => setTabsInSheet(e.nativeEvent.layout.y)} />

          {shown.length > 0 && (
            <View style={styles.panel} collapsable={false}>
              {shown.map(u => {
                // "Network · 3h" -> a small label on the left, the time on the right.
                const [label, when] = u.meta.split(' · ');
                const parts = u.body.split(' · ').map(p => p.trim()).filter(Boolean);
                return (
                  <Pressable track="home_update"
                    key={u.key}
                    onPress={u.onPress}
                    disabled={!u.onPress}
                    android_ripple={u.onPress ? { color: colors.accentFill } : undefined}
                    style={styles.row}
                    accessibilityRole={u.onPress ? 'button' : undefined}
                  >
                    {/* People: soft grey initials. Events and tips: a caramel circle. */}
                    <View style={[styles.icon, u.kind !== 'network' && styles.iconInk]}>{u.icon}</View>
                    <View style={styles.rowBody} collapsable={false}>
                      <View style={styles.metaRow} collapsable={false}>
                        <Text style={styles.rowText}>{u.title}</Text>
                        {!!when && <Text style={styles.when}>{when}</Text>}
                      </View>
                      {/* The kind in bold, then the first detail; any further
                          details (event status) sit on their own line. */}
                      <Text style={styles.updateDetail}>
                        <Text style={styles.meta}>{label}</Text>
                        {parts[0] ? `  ·  ${parts[0]}` : ''}
                      </Text>
                      {!!u.actions?.length && (
                        <View style={styles.actions}>
                          {u.actions.map(a => (
                            <Pressable
                              track={a.track}
                              key={a.label}
                              onPress={a.onPress}
                              accessibilityRole="button"
                              style={({ pressed }) => [styles.action, a.primary && styles.actionPrimary, pressed && styles.actionPressed]}
                            >
                              <Text style={[styles.actionText, a.primary && styles.actionTextPrimary]}>{a.label}</Text>
                            </Pressable>
                          ))}
                        </View>
                      )}
                      {parts.length > 1 && (
                        <View style={styles.statusRow}>
                          {parts.slice(1).map((p, i, all) => (
                            <View key={p} style={styles.status}>
                              {p === 'Happening now' && <View style={styles.liveDot} />}
                              <Text style={[styles.statusText, p === 'Happening now' && styles.statusLive]}>
                                {p}{i < all.length - 1 ? '  ·' : ''}
                              </Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
          {shown.length === 0 && (
            <Text style={styles.empty}>
              {filter === 'network'
                ? 'People you meet through a Commit appear here.'
                : filter === 'event'
                ? 'More events are on the way.'
                : filter === 'tip'
                ? "You're all set."
                : 'New updates will appear here.'}
            </Text>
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
                    <DateBlock iso={event.starts_at} size="sm" />
                    <Text style={styles.nextTitle}>{event.name}</Text>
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

        {/* The tabs (they ride with the page until they reach the banner, then pin). */}
        <Animated.View style={[styles.tabsFloat, { top: headerHeight, transform: [{ translateY: tabsY }] }]}>
          {FILTERS.map(f => {
            const active = f.key === filter;
            return (
              <Pressable track="home_filter"
                key={f.key}
                onPress={() => setFilter(f.key)}
                style={styles.tab}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{f.label}</Text>
              </Pressable>
            );
          })}
          <SlidingUnderline
            count={FILTERS.length}
            index={FILTERS.findIndex(f => f.key === filter)}
            lineWidth={56}
            color={colors.selected}
            inset={8}
          />
        </Animated.View>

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
              onPress={() => showDialog('Notifications', 'Coming soon.')}
              accessibilityRole="button"
              accessibilityLabel="Notifications"
            >
              <Bell size={22} color={colors.text} strokeWidth={2} />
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
    delta: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 6, backgroundColor: colors.positiveSoft, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 8 },
    deltaText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.positive },
    countLabel: { fontSize: 13, color: colors.onInk },
    bands: { fontSize: 11.5, color: colors.onInk, marginTop: 4 },
    pressed: { opacity: 0.85 },
    // The updates' white sheet: rounded top.
    sheet: { backgroundColor: colors.bg, paddingTop: 6 },
    panel: {
      marginHorizontal: SIDE,
      marginTop: 2,
    },
    week: { marginTop: 18, gap: 8 },
    weekCards: { paddingHorizontal: SIDE, gap: 10 },
    weekCard: { width: 204, minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    updatesHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, paddingHorizontal: 20 },
    h2: { fontFamily: fonts.bodyBold, fontSize: 19, fontWeight: semibold, color: colors.text },
    // The tabs float above the page on its ground, edge to edge.
    tabsFloat: {
      position: 'absolute',
      left: 0,
      right: 0,
      height: TABS_H,
      flexDirection: 'row',
      paddingHorizontal: 12,
      backgroundColor: colors.bg,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    // The underline sits on the divider (no gap below it).
    tab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingTop: 6 },
    tabText: { fontSize: 14, color: colors.muted, paddingBottom: 10 },
    tabTextActive: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
    // Flat rows split by hairlines, as in X: no cards, little padding.
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowBody: { flex: 1, gap: 1 },
    // One soft warm circle for every update, with an ink icon.
    icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentFill },
    iconInk: { backgroundColor: colors.accentFill },
    initials: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.text },
    metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    // A small uppercase label (NETWORK, EVENT, TIP) and the time on the right.
    meta: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.text },
    statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2, marginTop: 3 },
    status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    statusText: { fontSize: 12.5, lineHeight: 17, color: colors.muted },
    statusLive: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.positive },
    actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
    action: { minHeight: 30, paddingHorizontal: 14, borderRadius: 15, borderWidth: 1, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    actionPrimary: { backgroundColor: colors.ink, borderColor: colors.ink },
    actionPressed: { opacity: 0.7 },
    actionText: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
    actionTextPrimary: { color: colors.onInk },
    liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.liveFill },
    when: { fontSize: 12.5, color: colors.muted },
    rowText: { flexShrink: 1, fontFamily: fonts.bodyBold, fontWeight: semibold, fontSize: 14, lineHeight: 19, color: colors.text },
    updateDetail: { fontSize: 13, lineHeight: 18, color: colors.muted },
    empty: { fontSize: 13, color: colors.muted, paddingHorizontal: 20, paddingVertical: 18 },
  });
