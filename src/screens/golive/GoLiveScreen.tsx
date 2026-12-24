import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, Clock, Radio, Sparkles } from 'lucide-react-native';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { ApiError, REQUEST_CANCELLED } from '../../api/client';
import { coreApi } from '../../api/core';
import type { CommitQuota } from '../../api/types';
import { MatchingError, MatchingFailure } from '../../api/matching';
import { BottomSheet, SheetGroup, SheetOption } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { DiscoveryGuide } from '../../components/DiscoveryGuide';
import { MatchingProgress } from '../../components/MatchingProgress';
import { Card } from '../../components/Card';
import { DateBlock } from '../../components/DateBlock';
import { FilterSummary } from '../../components/FilterSummary';
import { GoLiveDisc } from '../../components/GoLiveDisc';
import { LiveSummary } from '../../components/LiveSummary';
import { IncomingCommitsBanner } from '../../components/IncomingCommitsBanner';
import { LiveMatchList } from '../../components/LiveMatchList';
import { GoLiveModeSwitch, GoLiveTop, useGoLiveHeaderHeight } from '../../components/GoLiveModeSwitch';
import { GoLiveRadar, RadarPerson, RadarPhase, useCountUp } from '../../components/GoLiveRadar';
import { Screen } from '../../components/Screen';
import { useNearby } from '../../context/NearbyContext';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { fewSeatsLabel, isFull } from '../../events/seats';
import { ConsentPurpose, GoLiveBlocker, useLive } from '../../context/LiveContext';
import { GoLiveStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { topMatches } from './LiveMatchesScreen';
import { AnywhereView } from './AnywhereView';
import { showDialog } from '../../components/DialogHost';
import { LiveDuration, usePrefs } from '../../context/PrefsContext';
import { confirmVisible } from '../../sci/pausedVisibility';
import { haptics } from '../../utils/haptics';
import { cleanIntentText, intentLengthMessage } from '../../utils/intentText';
import { trackTap } from '../../analytics/analytics';
import { MATCH_SEARCH_TIMEOUT_MS } from '../../config/env';

type Props = NativeStackScreenProps<GoLiveStackParamList, 'GoLive'>;

// The searching state plays at least this long, even if matching answers sooner.
const MIN_SEARCH_MS = 3000;
// Bounded automatic retries; manual retry remains available after failure.
const AUTO_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;
const RETRYABLE: MatchingFailure[] = ['MATCHING_FAILED', 'TIMED_OUT'];

// GOL-02: 30/60/90/120 min or until the event ends; default 60 (prefs).
const LIVE_DURATIONS: { value: LiveDuration; label: string; short: string }[] = [
  { value: 30, label: '30 min', short: '30m' },
  { value: 60, label: '1 hr', short: '1h' },
  { value: 90, label: '1.5 hr', short: '1.5h' },
  { value: 120, label: '2 hr', short: '2h' },
  { value: 'event', label: 'Until the event ends', short: 'End' },
];


const BLOCKER_MESSAGES: Record<Exclude<GoLiveBlocker, 'CONSENT_REQUIRED'>, string> = {
  REGISTRATION_REQUIRED: 'Register for this event first, then you can Go Live.',
  EVENT_NOT_ACTIVE: 'This event has ended.',
  LIVE_MODE_NOT_ENABLED: "Go Live isn't available for this event.",
  EVENT_NOT_FOUND: 'This event was cancelled.',
  TAKEN_OFFLINE: "You've been taken offline. Contact support if you think this is a mistake.",
};

const MATCHING_MESSAGES: Record<MatchingFailure, string> = {
  INTENT_HAS_PII: 'What you’re looking for includes personal details. Edit it in your filter, then try again.',
  WANT_TEXT_LENGTH_INVALID: 'Update what you’re looking for to 50–1,000 characters in your filters.',
  INTENT_FAILED: "We couldn't read what you're looking for. Try rephrasing it in your filter.",
  MATCHING_FAILED: "You're live, but matching failed.",
  TIMED_OUT: "Matching is delayed. Event Live is still on; retry or stop it below.",
  CONSENT_DENIED: 'Matching is off. Go Live again and allow matching.',
};

// Consent wording is the app's; Core keeps the policy version and hash.
// MATCHING text is placeholder plain language until the client approves it.
const CONSENT_PROMPTS: Record<ConsentPurpose, { title: string; body: string }> = {
  LIVE_MODE: {
    title: 'Allow Go Live?',
    body: 'Relevant people at this event can see you while you’re live. End it anytime.',
  },
  MATCHING: {
    title: 'Allow matching?',
    body: "Ol-ga finds relevant people at this event. They see your role and what you're looking for, never your name.",
  },
};

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
// "Looking for investors in edtech and ..." -> "Investors in edtech".
function shortIntent(text: string) {
  const t = text.trim().replace(/^(i'?m |i am )?(looking for|seeking|meeting|to meet)\s+/i, '');
  const words = t.split(/\s+/).slice(0, 4).join(' ').replace(/[,.;:]$/, '');
  return words ? words[0].toUpperCase() + words.slice(1) + (t.split(/\s+/).length > 4 ? '…' : '') : '';
}

const CHECK_IN_NOTE = 'Check in at the venue to appear in event matches.';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));


// GOL-02: how much more time a live session can take (the server caps it at
// the event's end).
const EXTEND_OPTIONS = [
  { minutes: 30, label: '+30 minutes' },
  { minutes: 60, label: '+1 hour' },
  { minutes: 120, label: '+2 hours' },
];

export function GoLiveScreen({ navigation }: Props) {
  const discoveryHeaderHeight = useGoLiveHeaderHeight();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { events, register } = useEvents();
  const [venueOpen, setVenueOpen] = useState(false);
  const [reserving, setReserving] = useState<string | null>(null);
  const { mode, setMode, available: nearbyAvailable, online } = useNearby();
  const disc = { fill: colors.charcoal, text: colors.onCharcoal };
  const {
    activeEvent,
    setActiveEvent,
    isLive,
    activeUntil,
    goLive,
    checkConsent,
    updateVisibility,
    recordConsentDecision,
    visibilityConfirmed,
    refreshStatus,
    stopLive,
    extendLive,
    runMatching,
    matches,
    passedIds,
    filters,
    intentText,
    committedIds,
    lastEnded,
    clearEnded,
  } = useLive();
  const {
    prefs: { liveDuration, privacy },
    setLiveDuration,
  } = usePrefs();
  const durationIndex = Math.max(0, LIVE_DURATIONS.findIndex((d) => d.value === liveDuration));
  // Commits left at this event, for the footer (refreshed as Commits are sent).
  const [quota, setQuota] = useState<CommitQuota | null>(null);
  const quotaEventId = isLive ? activeEvent?.eventId : undefined;
  useEffect(() => {
    if (!quotaEventId) {
      setQuota(null);
      return;
    }
    let live = true;
    coreApi
      .getCommitQuota(quotaEventId)
      .then((q) => live && setQuota(q))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [quotaEventId, committedIds.length]);
  const [now, setNow] = useState(() => Date.now());
  const [searching, setSearching] = useState(false);
  const [matchingFailed, setMatchingFailed] = useState(false);
  const searchRevision = useRef(0);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      searchRevision.current++;
    };
  }, []);

  // The room phase follows the clock (before -> open -> ended).
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Your registered events that haven't ended, soonest first. The room is
  // the one you picked (the event picker, or Go Live on an event's page)
  // while it's still yours, else the first.
  const myRooms = useMemo(
    () =>
      (events ?? [])
        .filter((e) => isRegistered(e) && new Date(e.ends_at).getTime() > now)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
    [events, now]
  );
  const room = myRooms.find((e) => e.event_id === activeEvent?.eventId) ?? myRooms[0] ?? null;
  const [pickerOpen, setPickerOpen] = useState(false);
  // More than one event to go live in: the name at the top picks between them.
  const canPick = !isLive && myRooms.length > 1;
  const pickRoom = (eventId: string) => {
    const next = myRooms.find((e) => e.event_id === eventId);
    setPickerOpen(false);
    if (next && next.event_id !== room?.event_id) setActiveEvent({ eventId: next.event_id, name: next.name, endsAt: next.ends_at, liveCount: next.live_count });
  };

  useEffect(() => {
    if (!room || isLive || room.event_id === activeEvent?.eventId) return;
    setActiveEvent({ eventId: room.event_id, name: room.name, endsAt: room.ends_at });
  }, [room, isLive, activeEvent?.eventId, setActiveEvent]);

  // Board 05: Go Live opens when the event starts. Check-in (done by event
  // staff) doesn't block it, but where the event requires check-in,
  // matching skips members who aren't CHECKED_IN: say so.
  const opensAt = room ? new Date(room.starts_at) : null;
  const beforeRoom = Boolean(opensAt && opensAt.getTime() > now);
  const awaitingCheckIn = Boolean(room?.check_in_required && room.registration_status !== 'CHECKED_IN');
  const liveCount = activeEvent?.liveCount;

  // Matching with bounded retries; the member stays live whatever happens.
  const match = useCallback(async () => {
    setSearching(true);
    setMatchingFailed(false);
    setError(null);
    const revision = ++searchRevision.current;
    const started = Date.now();
    let lastError: unknown;
    for (let attempt = 1; attempt <= AUTO_ATTEMPTS; attempt++) {
      try {
        if (revision !== searchRevision.current) return;
        const remaining = MATCH_SEARCH_TIMEOUT_MS - (Date.now() - started);
        if (remaining <= 0) { lastError = new MatchingError('TIMED_OUT'); break; }
        await runMatching({ timeoutMs: remaining });
        await wait(Math.max(0, MIN_SEARCH_MS - (Date.now() - started)));
        if (!mounted.current || revision !== searchRevision.current) return;
        setSearching(false);
        return;
      } catch (e) {
        if (revision !== searchRevision.current) return;
        if (e instanceof ApiError && e.code === REQUEST_CANCELLED) { setSearching(false); return; }
        lastError = e;
        const retryable = e instanceof MatchingError ? RETRYABLE.includes(e.reason) : !(e instanceof ApiError && e.status >= 400 && e.status < 500);
        if (!retryable || attempt === AUTO_ATTEMPTS || Date.now() - started >= MATCH_SEARCH_TIMEOUT_MS) break;
        await wait(Math.min(RETRY_DELAY_MS, Math.max(0, MATCH_SEARCH_TIMEOUT_MS - (Date.now() - started))));
      }
    }
    if (!mounted.current || revision !== searchRevision.current) return;
    setSearching(false);
    setMatchingFailed(true);
    setError(
      lastError instanceof MatchingError
        ? MATCHING_MESSAGES[lastError.reason]
        : lastError instanceof ApiError && lastError.status > 0
          ? "You're live, but we couldn't load matches."
          : "You're live, but we couldn't reach matching."
    );
  }, [runMatching]);

  async function handleGoLive() {
    if (!activeEvent || searching || stopping) return;
    if (!cleanIntentText(intentText)) {
      setError(intentLengthMessage(intentText) + ' Update your intent to go live.');
      return;
    }
    setError(null);
    if (!(await confirmVisible(privacy.paused, () => updateVisibility({ paused: false })))) return;
    // Ask for what isn't on record yet (Live Mode, then matching). An
    // unknown answer (no policy, offline) doesn't block: the server decides.
    for (const purpose of ['LIVE_MODE', 'MATCHING'] as const) {
      if ((await checkConsent(purpose)) === 'ASK') {
        askForConsent(purpose);
        return;
      }
    }
    setSearching(true);
    try {
      const blocker = await goLive();
      if (blocker) {
        setSearching(false);
        // Fallback: the server still wants LIVE_MODE consent.
        if (blocker === 'CONSENT_REQUIRED') askForConsent('LIVE_MODE');
        else setError(BLOCKER_MESSAGES[blocker]);
        return;
      }
    } catch (e) {
      setSearching(false);
      const unreachable = e instanceof ApiError && e.code === 'NETWORK_ERROR';
      // No internet: Nearby still finds people close by, over Bluetooth.
      setError(
        unreachable
          ? 'No internet. Switch to Anywhere to find people nearby over Bluetooth.'
          : "We couldn’t confirm Go Live. Try again."
      );
      return;
    }
    match();
  }

  // Records the answer, then carries on with Go Live (which asks for the
  // next missing consent). Declining matching records DENIED and stops.
  function askForConsent(purpose: ConsentPurpose) {
    const save = async (decision: 'GRANTED' | 'DENIED') => {
      try {
        await recordConsentDecision(purpose, decision);
      } catch (e) {
        setError(
          e instanceof ApiError && e.code === 'CONSENT_POLICY_NOT_ACTIVE'
            ? purpose === 'LIVE_MODE'
              ? "Go Live isn't available right now. Please try again later."
              : "Matching isn't available right now. Please try again later."
            : e instanceof ApiError && e.status > 0
              ? "Couldn't save your choice. Try again."
              : "Couldn't connect. Try again."
        );
        return;
      }
      if (decision === 'GRANTED') handleGoLive();
      else setError(MATCHING_MESSAGES.CONSENT_DENIED);
    };
    showDialog(CONSENT_PROMPTS[purpose].title, CONSENT_PROMPTS[purpose].body, [
      // Not now on Live Mode just closes; on matching it's a recorded decline.
      { text: 'Not now', style: 'cancel', onPress: purpose === 'MATCHING' ? () => save('DENIED') : undefined },
      { text: 'Allow', onPress: () => save('GRANTED') },
    ], { icon: purpose === 'MATCHING' ? Sparkles : Radio });
  }

  // GOL-02: more time on the same session, before it ends.
  const [extendOpen, setExtendOpen] = useState(false);
  const [extending, setExtending] = useState(false);

  async function extend(minutes: number) {
    if (extending) return;
    setExtending(true);
    try {
      const result = await extendLive(minutes);
      setExtendOpen(false);
      if (result === 'EXTENDED') haptics.success();
      else if (result === 'AT_EVENT_END') showDialog('Already live until the end', 'Your session runs until the event closes.', undefined, { icon: Clock });
      else showDialog('Your session has ended', 'Tap Go Live and confirm to start a new session.', undefined, { icon: Clock });
    } catch {
      showDialog("Couldn't add time", 'Check your connection and try again.', undefined, { icon: Clock, tone: 'danger' });
    } finally {
      setExtending(false);
    }
  }

  async function handleGoInvisible() {
    if (stopping) return;
    searchRevision.current++;
    setSearching(false);
    setStopping(true);
    setError(null);
    try {
      await stopLive();
      setMatchingFailed(false);
    } catch (e) {
      setError(e instanceof ApiError && e.status > 0 ? "Couldn't end your Go Live session. Try again." : "Couldn't connect. Try again.");
    } finally {
      setStopping(false);
    }
  }

  const openFilter = () => navigation.navigate('Filters');

  // Stable inputs for the radar, so this screen re-rendering (it does every
  // 30 s) never rebuilds it mid-animation.
  const people = useMemo<RadarPerson[]>(
    // No initials: names stay hidden until both accept, and headline letters read oddly.
    () => topMatches(matches, passedIds).map((card) => ({ id: card.match.member_id, initials: '' })),
    [matches, passedIds]
  );
  // The count on the card climbs with the avatars as they arrive.
  const counted = useCountUp(people.length, isLive && !searching && people.length > 0);
  const goLiveRef = useRef(handleGoLive);
  useEffect(() => {
    goLiveRef.current = handleGoLive;
  });
  const onHoldComplete = useCallback(() => {
    goLiveRef.current();
  }, []);
  const openMatches = useCallback(() => navigation.navigate('LiveMatches'), [navigation]);

  // Two ways to Go Live, on one switch: Event (this screen) and Everywhere
  // (general matching, with Nearby's Bluetooth built in). Live at an event,
  // the switch waits until it ends. With no choice made: the event when
  // there's one, else Everywhere (also with no internet: close by works without).
  const everywhere = !isLive && (mode === 'anywhere' || (mode === null && (!room || nearbyAvailable || online === false)));
  if (everywhere) {
    return <AnywhereView navigation={navigation} onSwitchMode={setMode} />;
  }
  // The pinned top bar: a title row, and the mode switch until live.
  const top = (title: React.ReactNode) => (scrollY: Animated.Value) => (
    <GoLiveTop scrollY={scrollY} modeSwitch={!isLive && <GoLiveModeSwitch mode="event" onChange={setMode} offline={online === false} scrollY={scrollY} />}>
      {title}
    </GoLiveTop>
  );
  const plainTitle = (
    <View style={styles.header}>
      <Text style={[styles.eventName, styles.centred]}>GO LIVE</Text>
    </View>
  );
  const picker = (
    <BottomSheet visible={pickerOpen} onClose={() => setPickerOpen(false)} title="Choose your event" subtitle="You Go Live in one event at a time.">
      <SheetGroup>
        {myRooms.map((e) => (
          <SheetOption track="event_pick" key={e.event_id} label={e.name} selected={e.event_id === room?.event_id} onPress={() => pickRoom(e.event_id)} />
        ))}
      </SheetGroup>
    </BottomSheet>
  );

  // No upcoming room: nothing to go live in.
  // Right after a session ends: what it produced (prototype), until Done.
  const summaryTop = (scrollY: Animated.Value) => (
    <GoLiveTop scrollY={scrollY}>
      <View style={styles.header}>
        <Text style={styles.summaryTitle}>Go Live</Text>
      </View>
    </GoLiveTop>
  );
  if (lastEnded && !isLive) {
    return (
      <Screen renderHeader={summaryTop}>
        <LiveSummary ended={lastEnded} onDone={clearEnded} />
      </Screen>
    );
  }

  if (!room) {
    return (
      <Screen renderHeader={top(plainTitle)}>
        <Text style={styles.h2}>Go Live works where members meet</Text>
        <GoLiveDisc locked label="GO LIVE" caption="REGISTER FIRST" fill={disc.fill} textColor={disc.text} />
        <Card>
          <Text style={styles.sub}>Register for an event to use Go Live there.</Text>
          <Button track="find_an_event" label="Find an event" variant="secondary" small style={styles.cardButton} onPress={() => navigation.getParent()?.navigate('EventsTab', { screen: 'Events' })} />
        </Card>
        <FilterSummary title="Who you'll see" intent={intentText} filters={filters} onChange={openFilter} />
      </Screen>
    );
  }

  // Board 05: before the event. Locked, and says so plainly.
  if (beforeRoom && !isLive) {
    return (
      <Screen renderHeader={top(plainTitle)}>
        <Text style={styles.h2}>Your event hasn’t started</Text>
        <GoLiveDisc locked label="GO LIVE" caption="OPENS AT START" fill={disc.fill} textColor={disc.text} />
        <Text style={styles.lead}>Nobody can see you.</Text>
        <Pressable track="event_picker_open" onPress={canPick ? () => setPickerOpen(true) : undefined} disabled={!canPick} accessibilityRole={canPick ? 'button' : undefined}>
          <Card style={styles.roomCard}>
            <DateBlock iso={room.starts_at} size="sm" />
            <View style={styles.flex}>
              <Text style={styles.h3}>{room.name}</Text>
              <Text style={styles.sub}>Go Live opens when this event starts.</Text>
            </View>
            {canPick && <ChevronDown size={18} color={colors.muted} />}
          </Card>
        </Pressable>
        <FilterSummary title="Who you'll see" intent={intentText} filters={filters} onChange={openFilter} />
        {picker}
      </Screen>
    );
  }

  // Boards 06 and 08: ready, then live. One tree for both, so the button can
  // rise and the radar can start without the screen being rebuilt.
  const count = people.length;
  const phase: RadarPhase = searching ? 'searching' : !isLive ? 'idle' : count > 0 ? 'found' : matches && !matchingFailed ? 'empty' : 'live';

  // The tags behind "Today:": what you're looking for, else your intent's first words.
  const todayTags = filters.lookingFor.length ? filters.lookingFor.slice(0, 2) : [shortIntent(intentText)].filter(Boolean);
  // Other events coming up at this venue.
  // Same venue: by id where Core sends one, else by name.
  const sameVenue = (e: typeof room) => (room.venue_id && e.venue_id ? e.venue_id === room.venue_id : !!room.venue && e.venue === room.venue);
  const venueEvents = room.venue || room.venue_id
    ? (events ?? []).filter((e) => sameVenue(e) && e.event_id !== room.event_id && new Date(e.starts_at).getTime() > now).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    : [];
  const venueNext = venueEvents.length ? { count: venueEvents.length, next: venueEvents[0] } : null;

  // As in the reference: "Go Live" with a Live badge, then the event bar.
  const endsAt = isLive && activeUntil ? activeUntil : new Date(room.ends_at);
  const roomTitle = (
    <View style={styles.liveHead}>
      <View style={styles.titleRow}>
        <Text style={styles.title} accessibilityRole="header">Go Live</Text>
        {isLive ? (
          <View style={styles.badge}>
            <View style={styles.badgeDot} />
            <Text style={styles.badgeText}>Live</Text>
          </View>
        ) : typeof liveCount === 'number' && liveCount > 0 ? (
          <View style={styles.badge}>
            <View style={styles.badgeDot} />
            <Text style={styles.badgeText}>{liveCount} live here</Text>
          </View>
        ) : null}
      </View>
      <Pressable track="event_picker_open"
        onPress={() => setPickerOpen(true)}
        disabled={!canPick}
        accessibilityRole={canPick ? 'button' : undefined}
        accessibilityLabel={canPick ? `${room.name}. Choose another event` : room.name}
        style={styles.eventBar}
      >
        <CalendarDays size={17} color={colors.text} strokeWidth={2} />
        <View style={styles.flex}>
          <Text style={styles.eventBarTitle} numberOfLines={2}>{isLive ? 'Live at ' : 'At '}{room.name}</Text>
          <Text style={styles.eventBarSub} numberOfLines={1}>
            {[room.venue, Number.isNaN(endsAt.getTime()) ? '' : `ends ${hhmm(endsAt)}`].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {canPick && <Text style={styles.change}>Change</Text>}
      </Pressable>
    </View>
  );

  async function reserve(eventId: string) {
    setReserving(eventId);
    try {
      await register(eventId);
      haptics.success();
    } catch {
      // The row stays on Reserve; they can try again.
    } finally {
      setReserving(null);
    }
  }

  return (
    <Screen renderHeader={top(roomTitle)}>
      <GoLiveRadar
        phase={phase}
        people={people}
        disabled={searching}
        onHoldComplete={onHoldComplete}
        confirmationMessage={`${liveDuration === 'event' ? 'Stay live until this event ends.' : `Go Live for up to ${LIVE_DURATIONS[durationIndex].label}.`} Your role and what you’re looking for may appear in event matches.`}
        onOpenMatches={openMatches}
        beforeConfirm={() => confirmVisible(privacy.paused, () => updateVisibility({ paused: false }))}
        headerAbove={!isLive ? discoveryHeaderHeight : undefined}
      />

      <DiscoveryGuide />
      {phase === 'idle' && (
        <>
          <Text style={styles.lead}>Tap or hold, then confirm to Go Live</Text>
          <Text style={styles.center}>Eligible members at this event may see your role and intent. Check-in may be required. Stop Event Live to end visibility, or wait until the time shown.</Text>
        </>
      )}
      {searching && <MatchingProgress previousCount={topMatches(matches, passedIds).length} />}
      {(phase === 'found' || (searching && people.length > 0)) && (
        <>
          <View style={styles.fitBlock}>
            <Text style={styles.fitLine}>
              {searching ? people.length : Math.max(1, counted)} relevant people
            </Text>
            {typeof liveCount === 'number' && liveCount > count && (
              <Text style={styles.fitSub}>
                {liveCount} members live · results are ranked for your intent
              </Text>
            )}
          </View>
          {/* What you're here for today, as in the prototype; Edit opens the filters. */}
          <View style={styles.today}>
            <Text style={styles.todayLabel}>Today:</Text>
            {todayTags.map((t) => (
              <View key={t} style={styles.todayTag}>
                <Text style={styles.todayTagText}>{t}</Text>
              </View>
            ))}
            <Text style={styles.todayEdit} onPress={openFilter} accessibilityRole="button" suppressHighlighting>
              Edit
            </Text>
          </View>
          {!!activeEvent && <IncomingCommitsBanner eventId={activeEvent.eventId} />}
          <LiveMatchList
            cards={topMatches(matches, passedIds)}
            committedIds={committedIds}
            onCommit={(memberId) => navigation.navigate('Commit', { memberId })}
            onOpen={openMatches}
            onPerson={(card) =>
              navigation.navigate('MemberProfile', {
                memberId: card.match.member_id,
                headline: card.profile?.headline,
                score: card.match.score,
                reason: card.match.reason_text || undefined,
                context: activeEvent ? `Live now at ${activeEvent.name}` : undefined,
                commit: !committedIds.includes(card.match.member_id),
              })
            }
          />
        </>
      )}
      {phase === 'empty' && (
        <>
          <Text style={styles.lead}>No matches right now</Text>
          <Text style={styles.center}>Adjust your filters to see more people.</Text>
          <Button track="adjust_filters" label="Adjust filters" variant="secondary" small style={styles.widen} onPress={openFilter} />
        </>
      )}
      {!visibilityConfirmed && <Button track="retry_live_status" label="Live status unconfirmed. Retry" variant="secondary" small onPress={() => void refreshStatus()} />}
      {awaitingCheckIn && <Text style={styles.center}>{CHECK_IN_NOTE}</Text>}
      {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
      {error && !cleanIntentText(intentText) && <Button track="edit_intent" label="Update your intent" variant="secondary" small onPress={openFilter} />}
      {isLive && matchingFailed && !searching && !stopping && (
        <Button track="try_matching_again"
          label="Try matching again"
          variant="secondary"
          onPress={() => {
            match();
          }}
        />
      )}
      {isLive && (
        <View style={styles.footer}>
          {/* Separate texts: on Android a nested Text can vanish when its first part changes. */}
          <View style={styles.footerLeft}>
            <Text style={styles.footerText}>
              {quota ? `${quota.remaining} of ${quota.limit} Commits left` : activeUntil ? `Live until ${hhmm(activeUntil)}` : 'Live'}
            </Text>
            {!!activeUntil && (
              <Text style={[styles.footerText, styles.extend]} onPress={() => { trackTap('go_live_extend'); setExtendOpen(true); }} accessibilityRole="button" suppressHighlighting>
                {'·  Extend'}
              </Text>
            )}
          </View>
          <Text
            style={[styles.endLive, stopping && styles.dimmed]}
            onPress={stopping ? undefined : () => { trackTap('end_go_live'); handleGoInvisible(); }}
            accessibilityRole="button"
            suppressHighlighting
          >
            {stopping ? 'Stopping…' : 'Stop Event Live'}
          </Text>
        </View>
      )}
      {isLive && venueNext && (
        <Pressable
          track="venue_more_events"
          onPress={() => setVenueOpen(true)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.venue, pressed && styles.dimmed]}
        >
          <View style={styles.venueIcon}>
            <CalendarDays size={18} color={colors.text} strokeWidth={2} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.h3}>
              {venueNext.count} more {venueNext.count === 1 ? 'event' : 'events'} at {room.venue}
            </Text>
            <Text style={styles.sub}>
              Next: {venueNext.next.name} · {new Date(venueNext.next.starts_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            </Text>
          </View>
          <Text style={styles.change}>See</Text>
        </Pressable>
      )}

      {/* How long to stay live (GOL-02), chosen before going live. */}
      {!isLive && (
        <View style={styles.duration}>
          <View style={styles.durationHead}>
            <Text style={styles.durationTitle}>Stay live for</Text>
          </View>
          <View style={styles.durationChips}>
            {LIVE_DURATIONS.map((d) => {
              const on = d.value === liveDuration;
              return (
                <Pressable track="go_live_duration"
                  key={String(d.value)}
                  onPress={() => {
                    if (!on) haptics.tick();
                    setLiveDuration(d.value);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.durationChip, on && styles.durationChipOn]}
                >
                  <Text style={[styles.durationChipText, on && styles.durationChipTextOn]}>{d.short}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {/* Once matches show, "Today: … Edit" above covers this. */}
      {phase !== 'found' && <FilterSummary title={isLive ? 'Live for' : "You're going live for"} intent={intentText} filters={filters} onChange={openFilter} />}
      {picker}
      {venueNext && (
        <BottomSheet visible={venueOpen} onClose={() => setVenueOpen(false)} title={`Coming up at ${room.venue}`} subtitle={`${venueNext.count} ${venueNext.count === 1 ? 'event' : 'events'}`}>
          {venueEvents.map((e) => {
            const mine = isRegistered(e);
            return (
              <Pressable track="venue_event_open"
                key={e.event_id}
                onPress={() => {
                  setVenueOpen(false);
                  navigation.getParent()?.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: e.event_id }, initial: false });
                }}
                accessibilityRole="button"
                style={styles.venueRow}
              >
                <DateBlock iso={e.starts_at} size="sm" ink />
                <View style={styles.flex}>
                  <Text style={styles.h3}>{e.name}</Text>
                  {typeof e.attendee_count === 'number' && e.attendee_count > 0 && <Text style={styles.venueFit}>{e.attendee_count} going</Text>}
                  {!!fewSeatsLabel(e) && <Text style={styles.fewSeats}>{fewSeatsLabel(e)}</Text>}
                </View>
                {mine ? (
                  <View style={styles.reserved}>
                    <Text style={styles.reservedText}>Reserved</Text>
                  </View>
                ) : isFull(e) ? (
                  <View style={styles.full}>
                    <Text style={styles.fullText}>Full</Text>
                  </View>
                ) : (
                  <Pressable track="venue_event_reserve"
                    onPress={() => reserve(e.event_id)}
                    disabled={reserving === e.event_id}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Reserve a seat at ${e.name}`}
                    style={({ pressed }) => [styles.reserve, pressed && styles.dimmed]}
                  >
                    <Text style={styles.reserveText}>{reserving === e.event_id ? '…' : 'Reserve'}</Text>
                  </Pressable>
                )}
              </Pressable>
            );
          })}
        </BottomSheet>
      )}
      <BottomSheet
        visible={extendOpen}
        onClose={() => !extending && setExtendOpen(false)}
        title="Stay live longer"
        subtitle="Same relevant people, no new search. Never past the event's end."
      >
        <SheetGroup>
          {EXTEND_OPTIONS.map((o) => (
            <SheetOption track="extend_choice" key={o.minutes} label={o.label} onPress={() => extend(o.minutes)} />
          ))}
        </SheetGroup>
      </BottomSheet>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1, minWidth: 0 },
    pressed: { opacity: 0.7 },
    // The event name sits in the centre; the live pill floats at the left
    // without pushing it off centre.
    header: { minHeight: 30, justifyContent: 'center' },
    liveHead: { gap: 10 },
    centredText: { textAlign: 'center' },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 30 },
    title: { fontFamily: fonts.headingExtraBold, fontSize: 22, fontWeight: semibold, color: colors.text },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.positiveSoft },
    badgeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.positive },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
    eventBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: colors.accentFill },
    eventBarTitle: { fontFamily: fonts.bodyBold, fontSize: 13.5, lineHeight: 18, fontWeight: semibold, color: colors.text },
    eventBarSub: { fontSize: 12, color: colors.muted, marginTop: 1 },
    change: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
    footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
    footerLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
    footerText: { fontSize: 12.5, color: colors.muted },
    endLive: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.danger },
    durationChips: { flexDirection: 'row', gap: 6 },
    durationChip: { flex: 1, height: 32, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    durationChipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    durationChipText: { fontSize: 12.5, color: colors.text },
    durationChipTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.onInk },
    venueRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    venueFit: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive, marginTop: 2 },
    reserved: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: colors.positiveSoft },
    reservedText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
    reserve: { height: 30, paddingHorizontal: 13, borderRadius: 15, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
    full: { height: 30, paddingHorizontal: 13, borderRadius: 15, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
    fullText: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.muted },
    fewSeats: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.danger, marginTop: 2 },
    reserveText: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.onInk },
    summaryTitle: { fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, letterSpacing: -0.3 },
    eventName: {
      fontFamily: fonts.monoBold,
      fontSize: 11,
      fontWeight: semibold,
      letterSpacing: 1.2,
      textTransform: 'uppercase',
      color: colors.muted,
    },
    // Room on both sides for the live pill ("● 12 LIVE"), so the name stays centred.
    eventNameBox: { marginHorizontal: 68, flexDirection: 'row', alignItems: 'center', gap: 4 },
    centred: { textAlign: 'center' },
    // On the left, leaving the right-hand end for the wordmark when live.
    status: { position: 'absolute', left: 0 },
    eyebrow: { fontFamily: fonts.monoBold, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: colors.muted, fontWeight: semibold },
    h2: { fontFamily: fonts.headingExtraBold, fontSize: 18, fontWeight: semibold, color: colors.text, marginTop: 4 },
    h3: { fontFamily: fonts.headingBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    fitBlock: { alignItems: 'center', gap: 2, marginTop: -44 },
    fitLine: { fontFamily: fonts.headingBold, fontSize: 15, fontWeight: semibold, color: colors.positive },
    fitSub: { fontSize: 12, color: colors.muted },
    eventMeta: { fontSize: 12, color: colors.muted, marginTop: 1 },
    today: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: -6 },
    todayLabel: { fontSize: 12.5, color: colors.muted },
    todayTag: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: colors.accentFill },
    todayTagText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.text },
    todayEdit: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.accent },
    venue: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    venueIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
    lead: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text, textAlign: 'center' },
    center: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, textAlign: 'center', marginTop: -6, paddingHorizontal: 8 },
    searching: { fontSize: 13, color: colors.muted, textAlign: 'center' },
    sub: { fontSize: 12.5, lineHeight: 18, color: colors.muted, marginTop: 1 },
    extend: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.accent },
    error: { color: colors.danger, fontSize: 12, textAlign: 'center' },
    roomCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    cardButton: { alignSelf: 'flex-start', marginTop: 12 },
    widen: { alignSelf: 'center' },
    visible: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    duration: { gap: 8, paddingHorizontal: 4 },
    durationTitle: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
    durationHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    durationValue: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    // Labels line up under the slider's stops (the track is inset by the thumb's half-width).
    durationStops: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6, marginTop: -4 },
    durationStop: { flex: 1, textAlign: 'center', fontSize: typeSize.caption, color: colors.muted },
    durationStopOn: { color: colors.text, fontWeight: semibold },
    dimmed: { opacity: 0.5 },
  });
