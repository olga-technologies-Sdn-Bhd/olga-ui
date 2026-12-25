import { features } from '../../config/features';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarX, ChevronLeft, ChevronRight, Plus } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { ApiError } from '../../api/client';
import { coreApi, type CoreEvent } from '../../api/core';
import { intentIdFor, nlpApi } from '../../api/nlp';
import { IntentTextInput } from '../../components/IntentTextInput';
import { cleanIntentText, intentLengthMessage } from '../../utils/intentText';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { EventGuideSheet, EventJourney, JourneyStep } from '../../components/events/EventGuide';
import { VenuePicture } from '../../components/VenuePicture';
import { Screen, useTabContentBottom, useTopInset } from '../../components/Screen';
import { Silhouette } from '../../components/Silhouette';
import { showDialog } from '../../components/DialogHost';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { isInvited } from '../../events/invitations';
import { EventNotice, eventNotices } from '../../events/notices';
import { fewSeatsLabel, isFull } from '../../events/seats';
import { CHECK_IN_OPENS_BEFORE_MS, checkInWindow } from '../../events/checkInCode';
import { useAuth } from '../../context/AuthContext';
import { useLive } from '../../context/LiveContext';
import { usePrefs } from '../../context/PrefsContext';
import { EventsStackParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { isEventLive } from './EventsScreen';

type Props = NativeStackScreenProps<EventsStackParamList, 'EventDetail'>;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "Thursday 18 December · 8:30 am"
function longDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} · ${time}`;
}

// "Thu 18 Dec", for the bar at the bottom.
function shortDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${WEEKDAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}

// Without a venue photo: a warm venue-like picture, the same for an event every time.
const TONES: [string, string][] = [
  ['#3B2A1E', '#120D0A'],
  ['#2E2A24', '#0E0C0A'],
  ['#3A2218', '#140A07'],
  ['#25303A', '#0B0F13'],
  ['#2F2A3A', '#0F0D14'],
];
function tonesFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 1000003;
  return TONES[Math.abs(h) % TONES.length];
}
const FACES = 7;

// Board 03: name, date and venue lead (no tagline). No Go Live before the
// event: signing up doesn't make you visible. Per-event intent and "Leave
// this event" need Core/NLP support, so the general intent shows here.
export function EventDetailScreen({ route, navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const paddingBottom = useTabContentBottom();
  const { getEvent, isGone, error: eventsError, register, answer, refresh, refreshIfStale } = useEvents();
  const { setActiveEvent, eventWant, setEventWant } = useLive();
  const { memberId } = useAuth();
  // Always the latest server data (admins can edit name, times, venue).
  const { eventId } = route.params;
  const intentText = eventWant(eventId);
  const listedEvent = getEvent(eventId);
  const gone = isGone(eventId);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [historyLookup, setHistoryLookup] = useState<{ key: string; event?: CoreEvent; failed?: boolean } | null>(null);
  const lookupKey = JSON.stringify([memberId, eventId, historyAttempt]);
  const historyResult = historyLookup?.key === lookupKey ? historyLookup : null;
  const needsHistory = route.params.history === true || !listedEvent || gone;
  const historyPending = needsHistory && Boolean(memberId) && !historyResult;
  const event = needsHistory ? historyResult?.event : listedEvent;
  const unavailable = (gone || route.params.history === true) && !historyPending && !historyResult?.failed && !event;

  useEffect(() => {
    if (!needsHistory || !memberId) return;
    const controller = new AbortController();
    coreApi.getEventHistoryItem(eventId, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setHistoryLookup({ key: lookupKey, event: value });
    }).catch(error => {
      if (!controller.signal.aborted) setHistoryLookup({ key: lookupKey, failed: !(error instanceof ApiError && error.status === 404) });
    });
    return () => controller.abort();
  }, [needsHistory, memberId, eventId, lookupKey]);

  // A missing event may have a cancellation notice from an older API.
  const [cancellation, setCancellation] = useState<EventNotice | null>(null);
  useEffect(() => {
    if (!unavailable) return;
    let active = true;
    coreApi
      .getNotifications()
      .then((page) => {
        if (active) setCancellation(eventNotices(page.items ?? []).find((n) => n.eventId === eventId && n.kind === 'cancelled') ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [unavailable, eventId]);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answering, setAnswering] = useState<'accept' | 'decline' | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(intentText);
  const { prefs, completeTip } = usePrefs();
  const minMatch = prefs.filters.minMatch;
  // "How Ol-ga events work": once, the first time a member opens an event they
  // could attend; any time after from "How it works".
  const [guideOpen, setGuideOpen] = useState(false);
  const firstGuide = Boolean(
    event && event.status !== 'COMPLETED' && event.status !== 'CANCELLED' && !prefs.tipsDone.eventGuide && new Date(event.ends_at).getTime() > Date.now() && !(memberId && event.host_member_id === memberId),
  );
  useEffect(() => {
    if (!firstGuide) return;
    const t = setTimeout(() => setGuideOpen(true), 600);
    return () => clearTimeout(t);
  }, [firstGuide]);
  const closeGuide = () => {
    setGuideOpen(false);
    completeTip('eventGuide');
  };
  // People live in this room who match the member's saved intent at their
  // minimum match. null until known: no intent yet, still processing, or the
  // call failed.
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const canCount = Boolean(event && isRegistered(event) && isEventLive(event));

  useFocusEffect(
    useCallback(() => {
      if (!canCount) {
        setMatchCount(null);
        return;
      }
      let active = true;
      nlpApi
        .getLiveMatchCount(eventId, intentIdFor(eventId, 'WANT'), minMatch / 100)
        .then((result) => {
          if (active) setMatchCount(result.count);
        })
        .catch(() => {
          if (active) setMatchCount(null);
        });
      return () => {
        active = false;
      };
    }, [canCount, eventId, minMatch])
  );

  useFocusEffect(
    useCallback(() => {
      refreshIfStale();
    }, [refreshIfStale])
  );

  if (!event) {
    return (
      <Screen>
        <BackHeader onBack={() => navigation.goBack()} />
        {unavailable && cancellation?.eventId === eventId ? (
          <View style={styles.head} accessibilityLiveRegion="polite">
            {!!cancellation.name && <Text style={styles.h2}>{cancellation.name}</Text>}
            <Text style={styles.cancelled}>This event was cancelled.</Text>
            {!!cancellation.reason && <Text style={styles.description}>{cancellation.reason}</Text>}
          </View>
        ) : (
          <Text style={styles.sub} accessibilityLiveRegion="polite">
            {historyPending ? 'Loading event…' : unavailable ? 'This event is no longer available.' : eventsError || historyResult?.failed ? "Couldn't load this event." : 'Loading event…'}
          </Text>
        )}
        {!historyPending && !unavailable && (eventsError || historyResult?.failed) && <Button track="try_again" label="Try again" onPress={() => { void refresh(); setHistoryAttempt(value => value + 1); }} />}
      </Screen>
    );
  }
  const registered = isRegistered(event);
  const open = isEventLive(event);
  const checkedIn = event.registration_status === 'CHECKED_IN';
  // Check-in (the venue QR, or staff at the desk) doesn't block Go Live, but
  // where the event requires it, matching skips members not checked in.
  const awaitingCheckIn = Boolean(event.check_in_required && !checkedIn);
  // Members scan the venue's QR to check in (from 2 h before the start).
  const checkInState = checkInWindow(event.starts_at, event.ends_at);
  const opensAt = new Date(new Date(event.starts_at).getTime() - CHECK_IN_OPENS_BEFORE_MS).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  async function handleRegister() {
    setRegistering(true);
    setError(null);
    try {
      await register(eventId);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'EVENT_NOT_FOUND') {
        setError('This event is no longer available.');
      } else if (e instanceof ApiError && e.code === 'EVENT_CAPACITY_EXCEEDED') {
        setError('This event just filled up.');
      } else {
        setError("We couldn’t confirm your registration. Try again.");
      }
      if (e instanceof ApiError) console.warn(`Event registration failed (${e.code}), correlation_id=${e.correlationId}`);
    } finally {
      setRegistering(false);
    }
  }

  async function handleAnswer(accept: boolean) {
    if (answering) return;
    setAnswering(accept ? 'accept' : 'decline');
    setError(null);
    try {
      await answer(eventId, accept);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      setError(
        code === 'EVENT_CAPACITY_EXCEEDED' ? 'This event just filled up.'
          : code === 'EVENT_NOT_AVAILABLE' || code === 'EVENT_INVITATION_NOT_FOUND' ? 'This invitation is no longer open.'
            : 'That didn’t work. Check your connection and try again.',
      );
    } finally {
      setAnswering(null);
    }
  }

  function confirmDecline() {
    showDialog('Decline this invitation?', 'You can still register later if there’s a seat.', [
      { text: 'Go back', style: 'cancel' },
      { text: 'Decline', style: 'destructive', onPress: () => handleAnswer(false) },
    ], { icon: CalendarX });
  }

  function handleGoLive() {
    if (!event) return;
    setActiveEvent({ eventId: event.event_id, name: event.name, endsAt: event.ends_at, liveCount: event.live_count });
    navigation.getParent()?.navigate('GoLiveTab', { screen: 'GoLive' });
  }

  function startEditing() {
    setDraft(intentText);
    setEditing(true);
  }

  function saveIntent() {
    const clean = cleanIntentText(draft);
    if (!clean) return;
    setEventWant(eventId, clean);
    setEditing(false);
  }

  const cancelled = event.status === 'CANCELLED';
  const ended = cancelled || event.status === 'COMPLETED' || new Date(event.ends_at).getTime() <= Date.now();
  const scanAvailable = !ended && registered && !checkedIn && checkInState === 'open';
  const liveAvailable = registered && open && event.live_mode_enabled;
  const prioritizeScan = scanAvailable && (awaitingCheckIn || !liveAvailable);

  const hosting = Boolean(memberId && event.host_member_id === memberId);
  const full = !ended && !hosting && isFull(event);
  const invited = !ended && !hosting && isInvited(event);
  const fewSeats = fewSeatsLabel(event);
  const going = typeof event.attendee_count === 'number' ? event.attendee_count : null;
  const fits = open && matchCount !== null && matchCount > 0 ? matchCount : null;
  const openScan = () => navigation.navigate('CheckInScan', { eventId });
  // Where the member is in the event: register, check in, Go Live.
  const checkInDetail = checkedIn
    ? 'You’re checked in.'
    : checkInState === 'closed'
      ? 'Check-in has closed.'
      : checkInState === 'before'
        ? `Opens ${opensAt}. Scan the QR at the entrance.`
        : event.check_in_required
          ? 'Scan the QR at the entrance. Needed to appear in matches here.'
          : 'Scan the QR at the entrance.';
  const journey: JourneyStep[] = [
    {
      key: 'register',
      title: registered ? 'Registered' : invited ? 'Accept your invitation' : 'Register',
      detail: registered ? 'Your seat is saved.' : full ? 'This event is full.' : 'Save your seat. Takes a second.',
      state: registered ? 'done' : 'now',
      onPress: !registered && !invited && !full ? handleRegister : undefined,
    },
    {
      key: 'check_in',
      title: checkedIn ? 'Checked in' : 'Check in at the door',
      detail: checkInDetail,
      state: checkedIn ? 'done' : scanAvailable ? 'now' : 'later',
      onPress: scanAvailable ? openScan : undefined,
    },
    {
      key: 'go_live',
      title: 'Go Live',
      detail: !event.live_mode_enabled
        ? 'Matching is off at this event.'
        : liveAvailable
          ? 'Open Go Live and start a session to find matches here.'
          : 'When the event starts, see who in the room fits your goals.',
      state: liveAvailable && (!awaitingCheckIn || !scanAvailable) ? 'now' : 'later',
      onPress: liveAvailable ? handleGoLive : undefined,
    },
  ];
  const showJourney = !ended && !hosting && (!full || registered);

  // The pinned bar: what to do next, or (registered, nothing to do yet) a quiet confirmation.
  const actions = [
    features.hosting && hosting && !ended && { key: 'manage_event', label: 'Manage event', primary: true, onPress: () => navigation.navigate('HostedEvent', { eventId }) },
    invited && { key: 'invitation_decline', label: 'Decline', primary: false, loading: answering === 'decline', onPress: confirmDecline },
    invited && !full && { key: 'invitation_accept', label: 'Accept', primary: true, loading: answering === 'accept', onPress: () => handleAnswer(true) },
    !registered && !invited && !ended && !full && !hosting && { key: 'register', label: fewSeats ? `Register · ${fewSeats}` : 'Register', primary: true, loading: registering, onPress: handleRegister },
    prioritizeScan && { key: 'scan_qr_code', label: 'Scan QR code', primary: true, onPress: () => navigation.navigate('CheckInScan', { eventId }) },
    liveAvailable && { key: 'go_live', label: 'Go Live', primary: !prioritizeScan, onPress: handleGoLive },
    scanAvailable && !prioritizeScan && { key: 'scan_qr_code_2', label: 'Scan QR code', primary: false, onPress: () => navigation.navigate('CheckInScan', { eventId }) },
  ].filter(Boolean) as { key: string; label: string; primary: boolean; loading?: boolean; onPress: () => void }[];

  return (
    <View style={styles.page}>
    <Screen onRefresh={refresh} contentStyle={[styles.content, { paddingBottom: paddingBottom + 76 }]}>
      <VenuePicture venueId={event.venue_id} tones={tonesFor(event.event_id)} style={{ ...styles.hero, height: 160 + topInset }} glow={1.15} shade />

      <View style={styles.head}>
        {open && (
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>Happening now</Text>
          </View>
        )}
        <Text style={styles.h2}>{event.name}</Text>
        <Text style={styles.sub}>
          {longDate(event.starts_at)}
          {!!event.venue && ' · '}
          {/* An Ol-ga venue opens its place page; a custom venue is just its name. */}
          {!!event.venue && (features.places && event.venue_id && !ended ? (
            <Text style={styles.venueLink} onPress={() => navigation.navigate('PlaceDetail', { placeId: event.venue_id! })} accessibilityRole="link" suppressHighlighting>
              {event.venue}
            </Text>
          ) : event.venue)}
        </Text>
        {cancelled && <Text style={styles.cancelled}>This event was cancelled{event.history_at ? ` on ${shortDate(event.history_at)}` : ''}.{event.cancellation_reason ? ` ${event.cancellation_reason}` : ''}</Text>}
        {registered && !ended && (
          <Text style={styles.status}>
            {checkedIn ? '✓ Checked in' : '✓ Registered'}
            {awaitingCheckIn ? ' · check in to appear in matches' : liveAvailable ? ' · Go Live to be matched here' : ''}
            {!checkedIn && checkInState === 'before' ? ` · Check-in opens ${opensAt}` : ''}
          </Text>
        )}
        {invited && <Text style={styles.status}>{full ? 'You’re invited, but the event is full.' : 'You’re invited to this event.'}</Text>}
        {eventsError && <Text style={styles.sub} accessibilityLiveRegion="polite">{eventsError}</Text>}
        {error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
      </View>

      {showJourney && <EventJourney steps={journey} onHowItWorks={() => setGuideOpen(true)} />}

      {/* Who's going: a dark card, as in the reference; opens the list. */}
      <Pressable disabled={ended} track="whos_going"
        onPress={() => navigation.navigate('WhosGoing', { eventId })}
        accessibilityRole="button"
        style={({ pressed }) => [styles.going, pressed && styles.pressed]}
      >
        <View style={styles.flex}>
          <Text style={styles.goingLabel}>WHO’S GOING</Text>
          <Text style={styles.goingTitle}>
            {fits !== null
              ? `${fits} ${fits === 1 ? 'person fits' : 'people fit'} your intent`
              : going
                ? `${going.toLocaleString('en-US')} ${going === 1 ? 'professional' : 'professionals'} registered`
                : going === 0 && !ended
                  ? 'Be the first to register'
                : ended ? 'No registrations' : 'See who’s going'}
          </Text>
          {fits !== null && going !== null && <Text style={styles.goingSub}>{going.toLocaleString('en-US')} registered</Text>}
        </View>
        {!ended && <ChevronRight size={18} color={colors.onInk} />}
      </Pressable>
      {!!going && (
        <View style={styles.facesBlock}>
          <View style={styles.faces}>
            {Array.from({ length: Math.min(FACES, going) }, (_, i) => (
              <View key={i} style={[styles.face, i > 0 && styles.faceOverlap]}>
                <Silhouette size="sm" />
              </View>
            ))}
            {going > FACES && <Text style={styles.more}>+{(going - FACES).toLocaleString('en-US')}</Text>}
          </View>
          <Text style={styles.hint}>Names appear only when you connect.</Text>
        </View>
      )}

      {!!event.description && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>About this event</Text>
          <Text style={styles.description}>{event.description}</Text>
        </View>
      )}

      {!ended && (
      <View style={styles.section}>
        <View style={styles.space}>
          <Text style={styles.sectionTitle}>What you're looking for</Text>
          {!editing && !!intentText.trim() && (
            <Pressable track="edit_intent" onPress={startEditing} hitSlop={10} accessibilityRole="button">
              <Text style={styles.link}>Edit</Text>
            </Pressable>
          )}
        </View>
        {editing ? (
          <View style={styles.editor}>
            <IntentTextInput kind="want" value={draft} onChangeText={setDraft} autoFocus />
            <Text style={styles.hint}>Applies to all events.</Text>
            <View style={styles.editorActions}>
              <Button track="cancel" label="Cancel" variant="ghost" small style={styles.flex} onPress={() => setEditing(false)} />
              <Button track="save_changes" label="Save changes" small style={styles.flex} onPress={saveIntent} disabled={!cleanIntentText(draft)} />
            </View>
          </View>
        ) : intentText.trim() ? (
          <View style={styles.intentBox}>
            <Text style={styles.intent}>{intentText.trim()}</Text>
            {!cleanIntentText(intentText) && <Text style={styles.hint}>{intentLengthMessage(intentText)} Edit before going live.</Text>}
          </View>
        ) : (
          <Pressable track="edit_intent"
            onPress={startEditing}
            accessibilityRole="button"
            style={({ pressed }) => [styles.intentEmpty, pressed && styles.pressed]}
          >
            <View style={styles.plus}>
              <Plus size={18} color={colors.onBrand} strokeWidth={2.4} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.intentPrompt}>Add what you're looking for</Text>
              <Text style={styles.goingSub}>Describe who you’d like to meet.</Text>
            </View>
          </Pressable>
        )}
      </View>
      )}
    </Screen>

      {actions.length > 0 ? (
        <View style={[styles.bar, { paddingBottom: paddingBottom - 8 }]}>
          {actions.map((a) => (
            <Pressable key={a.key} track={a.key.replace('_2', '')}
              onPress={a.loading ? undefined : a.onPress}
              accessibilityRole="button"
              style={({ pressed }) => [styles.btn, a.primary ? styles.btnInk : styles.btnOutline, pressed && styles.pressed]}
            >
              <Text style={a.primary ? styles.btnInkText : styles.btnOutlineText}>{a.loading ? '…' : a.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : registered || ended || full ? (
        <View style={[styles.bar, { paddingBottom: paddingBottom - 8 }]}>
          <View style={[styles.reserved, (ended || full) && styles.endedBar]}>
            <Text style={[styles.reservedText, (ended || full) && styles.endedText]}>{full ? 'Event is full' : ended ? (cancelled ? 'Event cancelled' : checkedIn ? 'You attended' : registered ? 'You registered' : 'This event has ended') : checkedIn ? 'Checked in' : 'Registered'} · {shortDate(event.starts_at)}</Text>
          </View>
        </View>
      ) : null}

      <EventGuideSheet visible={guideOpen} onClose={closeGuide} />

      <Pressable track="back" onPress={() => navigation.goBack()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={[styles.back, { top: topInset + 8 }]}>
        <ChevronLeft size={26} color="#FFFFFF" strokeWidth={2.4} />
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    page: { flex: 1, backgroundColor: colors.bg },
    content: { gap: 14, paddingTop: 0 },
    hero: { marginHorizontal: -20 },
    back: { position: 'absolute', left: 10, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    head: { gap: 4 },
    liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginBottom: 2 },
    liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.positive },
    liveText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
    status: { fontFamily: fonts.bodyBold, fontSize: 12.5, lineHeight: 17, fontWeight: semibold, color: colors.positive, marginTop: 4 },
    goingLabel: { fontFamily: fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.8, fontWeight: semibold, color: colors.onInk, opacity: 0.6 },
    facesBlock: { gap: 6, marginTop: -4 },
    faces: { flexDirection: 'row', alignItems: 'center' },
    face: { borderRadius: 999, borderWidth: 2, borderColor: colors.bg },
    faceOverlap: { marginLeft: -8 },
    more: { fontSize: 12, color: colors.muted, marginLeft: 8 },
    bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 8, backgroundColor: colors.bg },
    btn: { flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    btnInk: { backgroundColor: colors.ink },
    btnInkText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.onInk },
    btnOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, backgroundColor: colors.bg },
    btnOutlineText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    reserved: { flex: 1, height: 44, borderRadius: 22, backgroundColor: colors.positiveSoft, alignItems: 'center', justifyContent: 'center' },
    endedBar: { backgroundColor: colors.surface2 },
    endedText: { color: colors.muted },
    reservedText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.positive },
    pressed: { opacity: 0.7 },
    space: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    h2: { fontFamily: fonts.headingExtraBold, fontSize: 22, lineHeight: 28, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 13, lineHeight: 18, color: colors.muted },
    venueLink: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: '#1D9BF0' },
    section: { gap: 6, marginTop: 4 },
    sectionTitle: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    link: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
    going: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 14, backgroundColor: colors.ink },
    goingTitle: { fontFamily: fonts.bodyBold, fontSize: 15, lineHeight: 20, fontWeight: semibold, color: colors.onInk, marginTop: 3 },
    goingSub: { fontSize: 12, color: colors.onInk, opacity: 0.7, marginTop: 1 },
    description: { lineHeight: 19, color: colors.text, fontSize: 13.5 },
    editor: { gap: 8 },
    editorActions: { flexDirection: 'row', gap: 8 },
    intentBox: { backgroundColor: colors.accentSoft, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
    intent: { fontSize: 13, lineHeight: 18, color: colors.text },
    // No intent yet: a clear, tappable invitation rather than faint text.
    intentEmpty: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderWidth: 1.5,
      borderColor: colors.outline,
      borderRadius: radius.md,
      padding: 14,
    },
    plus: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
    intentPrompt: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    hint: { fontSize: typeSize.supporting, color: colors.muted },
    error: { color: colors.danger, fontSize: typeSize.supporting },
    cancelled: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.danger },
  });
