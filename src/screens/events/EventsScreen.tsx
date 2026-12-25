import { features } from '../../config/features';
import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { CompositeScreenProps, useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, ChevronDown, Plus, ScanLine } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PlacesView } from '../places/PlacesView';
import { Pressable } from '../../components/Pressable';
import { ApiError } from '../../api/client';
import { coreApi, CoreEvent } from '../../api/core';
import { Button } from '../../components/Button';
import { DateBlock } from '../../components/DateBlock';
import { hiddenRefreshIndicatorProps, OlgaRefreshIndicator } from '../../components/OlgaRefreshIndicator';
import { usePullToRefresh, useTabContentBottom, useTopInset } from '../../components/Screen';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { checkInWindow } from '../../events/checkInCode';
import { fewSeatsLabel, isFull } from '../../events/seats';
import { EventsStackParamList, MainTabParamList } from '../../navigation/types';
import { isInvited } from '../../events/invitations';
import { useAuth } from '../../context/AuthContext';
import { HostingTab } from './HostingTab';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';
import { usePollWhileFocused } from '../../utils/usePollWhileFocused';

type Props = CompositeScreenProps<
  NativeStackScreenProps<EventsStackParamList, 'Events'>,
  BottomTabScreenProps<MainTabParamList>
>;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type Tab = 'upcoming' | 'hosting' | 'past';
type Section = 'events' | 'places';

export function isEventLive(event: CoreEvent, now = Date.now()) {
  return event.status !== 'CANCELLED' && event.status !== 'COMPLETED' && new Date(event.starts_at).getTime() <= now && now < new Date(event.ends_at).getTime();
}

// Show the member's current or next reservation first, followed by the
// registered and open event lists.
export function EventsScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const paddingBottom = useTabContentBottom();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const { events, error, refresh, refreshIfStale, register } = useEvents();
  const { memberId } = useAuth();
  const [tab, setTab] = useState<Tab>('upcoming');
  const [history, setHistory] = useState<{ memberId: string; items: CoreEvent[]; nextCursor: string | null } | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const historyRequest = useRef<AbortController | null>(null);
  const historyLoaded = useRef<{ memberId: string; at: number } | null>(null);
  const memberHistory = history?.memberId === memberId ? history : null;

  const loadHistory = useCallback(async (cursor: string | null = null) => {
    if (!memberId || (cursor && historyRequest.current)) return;
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const { value, fromCache } = await coreApi.getEventHistory(cursor, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setHistory(previous => {
        const existing = cursor && previous?.memberId === memberId ? previous.items : [];
        const items = [...new Map([...existing, ...value.items].map(event => [event.event_id, event])).values()];
        return { memberId, items, nextCursor: value.next_cursor ?? null };
      });
      if (!cursor && !fromCache) historyLoaded.current = { memberId, at: Date.now() };
      if (fromCache) setHistoryError('Showing saved event history. Pull down to refresh.');
    } catch {
      if (!controller.signal.aborted) setHistoryError("Couldn't load event history. Try again.");
    } finally {
      if (historyRequest.current === controller) {
        historyRequest.current = null;
        setHistoryLoading(false);
      }
    }
  }, [memberId]);

  const refreshScreen = useCallback(async () => {
    await Promise.all([refresh(), tab === 'past' ? loadHistory() : Promise.resolve()]);
  }, [refresh, tab, loadHistory]);
  const { refreshing, handleRefresh } = usePullToRefresh(refreshScreen);
  const [section, setSection] = useState<Section>('events');
  // Home → "Ol-ga places near you" → See all opens on Places.
  const askedSection = route.params?.section;
  useEffect(() => {
    if (askedSection) setSection(askedSection);
  }, [askedSection]);
  // null = all locations.
  const [location, setLocation] = useState<string | null>(null);
  const [choosingLocation, setChoosingLocation] = useState(false);
  const [registering, setRegistering] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);

  // Refetch whenever the screen comes into focus (e.g. back from a register).
  useFocusEffect(
    useCallback(() => {
      refreshIfStale(); // at most every ~30 s; pull to refresh forces it
      const lastHistory = historyLoaded.current;
      if (tab === 'past' && (!lastHistory || lastHistory.memberId !== memberId || Date.now() - lastHistory.at >= 30_000)) void loadHistory();
      return () => historyRequest.current?.abort();
    }, [refreshIfStale, tab, memberId, loadHistory])
  );

  async function handleRegister(eventId: string) {
    setRegistering(eventId);
    setRegisterError(null);
    try {
      await register(eventId);
    } catch (e) {
      setRegisterError(
        e instanceof ApiError && e.code === 'EVENT_NOT_FOUND'
          ? 'This event is no longer available.'
          : e instanceof ApiError && e.code === 'EVENT_CAPACITY_EXCEEDED'
          ? 'This event just filled up.'
          : e instanceof ApiError && e.status > 0
            ? "Couldn't register for this event. Try again."
            : "Couldn't connect. Try again."
      );
    } finally {
      setRegistering(null);
    }
  }

  const [now, setNow] = useState(Date.now);
  // Keep local time labels and the check-in action current while Events is open.
  usePollWhileFocused(() => setNow(Date.now()), 15_000);
  const all = events ?? [];
  const upcomingEvents = all.filter((e) => e.status !== 'CANCELLED' && e.status !== 'COMPLETED' && new Date(e.ends_at).getTime() > now);
  const locations = [...new Set(upcomingEvents.map((e) => e.venue?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const activeLocation = location && locations.includes(location) ? location : null;
  const upcoming = upcomingEvents.filter(e => !activeLocation || e.venue?.trim() === activeLocation);
  const past = memberHistory?.items ?? [];
  const registered = upcoming.filter(isRegistered);
  const open = upcoming.filter((e) => !isRegistered(e));
  const featured = registered.find(event => isEventLive(event, now)) ?? registered[0];
  const featuredStart = featured ? new Date(featured.starts_at) : null;
  const minutesToStart = featuredStart ? Math.ceil((featuredStart.getTime() - now) / 60000) : 0;
  const startsToday = featuredStart?.toDateString() === new Date(now).toDateString();
  const featuredLabel = featured && isEventLive(featured, now) ? 'HAPPENING NOW'
    : startsToday && minutesToStart > 0 && minutesToStart <= 60 ? `TODAY · STARTS IN ${minutesToStart} MIN`
    : startsToday ? 'TODAY' : 'YOUR NEXT EVENT';
  const otherRegistered = registered.filter(event => event.event_id !== featured?.event_id);
  const canScan = (event: CoreEvent, at: number) => event.registration_status !== 'CHECKED_IN'
    && checkInWindow(event.starts_at, event.ends_at, at) === 'open';
  const canScanFeatured = Boolean(featured && canScan(featured, now));

  function renderEvent(event: CoreEvent) {
    const mine = isRegistered(event);
    const cancelled = event.status === 'CANCELLED';
    const isPast = cancelled || event.status === 'COMPLETED' || new Date(event.ends_at).getTime() <= now;
    const start = new Date(event.starts_at);
    const live = isEventLive(event, now) && typeof event.live_count === 'number' && event.live_count > 0;
    const fewSeats = isPast ? null : fewSeatsLabel(event);
    const count = typeof event.attendee_count === 'number' ? event.attendee_count : null;
    const fit = live
      ? `● ${event.live_count} live now`
      : count
        ? `${count.toLocaleString('en-US')} ${count === 1 ? 'member' : 'members'} ${isPast ? 'registered' : 'going'}`
        : null;
    return (
      <Pressable track="event_open"
        key={event.event_id}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        onPress={() => navigation.navigate('EventDetail', { eventId: event.event_id, history: tab === 'past' })}
        accessibilityRole="button"
        accessibilityLabel={event.name}
      >
        <DateBlock iso={event.starts_at} size="sm" ink={!isPast} outlined={isPast} />
        <View style={styles.flex}>
          <Text style={styles.h3}>{event.name}</Text>
          <Text style={styles.where}>{[WEEKDAYS[start.getDay()].slice(0, 3), event.venue].filter(Boolean).join(' · ')}</Text>
          {!!fit && <Text style={[styles.fit, isPast && styles.fitPast]}>{fit}</Text>}
          {!!fewSeats && <Text style={styles.fewSeats}>{fewSeats}</Text>}
        </View>
        {cancelled ? (
          <Text style={[styles.tagPast, { color: colors.danger }]}>Cancelled</Text>
        ) : !isPast && !!memberId && event.host_member_id === memberId ? (
          features.hosting && (
            <View style={styles.tag}>
              <Text style={styles.tagGoing}>Hosting</Text>
            </View>
          )
        ) : mine && !isPast ? (
          <View style={styles.tag}>
            <Check size={11} color={colors.positive} strokeWidth={3} />
            <Text style={styles.tagGoing}>Going</Text>
          </View>
        ) : isInvited(event, now) ? (
          <View style={styles.tag}>
            <Text style={styles.tagGoing}>Invited</Text>
          </View>
        ) : !isPast && isFull(event) ? (
          <View style={styles.tagFull}>
            <Text style={styles.tagFullText}>Full</Text>
          </View>
        ) : !isPast ? (
          <Pressable track="register"
            onPress={() => handleRegister(event.event_id)}
            disabled={registering === event.event_id}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Register for ${event.name}`}
            style={({ pressed }) => [styles.tagButton, pressed && styles.rowPressed]}
          >
            <Text style={styles.tagButtonText}>{registering === event.event_id ? '…' : 'Register'}</Text>
          </Pressable>
        ) : mine ? (
          <Text style={styles.tagPast}>{event.registration_status === 'CHECKED_IN' ? 'Attended' : 'Registered'}</Text>
        ) : null}
      </Pressable>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.top, { paddingTop: 12 + topInset }]}>
        <View style={styles.header}>
          <Text style={styles.title}>Events</Text>
          {/* At the venue: scan its check-in QR, whichever event it is. */}
          <Pressable track="events_scan"
            onPress={() => navigation.navigate('CheckInScan')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Scan an event's check-in code"
            style={({ pressed }) => [styles.scan, pressed && styles.rowPressed]}
          >
            <ScanLine size={22} color={colors.text} strokeWidth={2} />
          </Pressable>
          {features.hosting && (
            <Pressable track="olgo_host"
              onPress={() => navigation.navigate('HostEvent')}
              accessibilityRole="button"
              accessibilityLabel="Host an event with Ol-go"
              style={({ pressed }) => [styles.olgo, pressed && styles.rowPressed]}
            >
              <Plus size={15} color={colors.onBrand} strokeWidth={2.6} />
              <Text style={styles.olgoText}>Ol-go</Text>
            </Pressable>
          )}
        </View>

        {/* Events | Places, as one segmented control. */}
        <View style={styles.segment} accessibilityRole="tablist">
          {(['events', 'places'] as const).map((key) => {
            const on = section === key;
            return (
              <Pressable track="events_section"
                key={key}
                onPress={() => setSection(key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={[styles.segmentItem, on && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{key === 'events' ? 'Events' : 'Places'}</Text>
              </Pressable>
            );
          })}
        </View>

        {section === 'events' && (
          <View style={styles.filters}>
            {([['upcoming', 'For you'], ['hosting', 'Hosting'], ['past', 'Past']] as const).map(([key, label]) => {
              if (key === 'hosting' && !features.hosting) return null;
              const on = tab === key;
              return (
                <Pressable track="events_tab"
                  key={key}
                  onPress={() => setTab(key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => [styles.filter, on && styles.filterOn, pressed && styles.pressedChip]}
                >
                  <Text style={[styles.filterText, on && styles.filterTextOn]}>{label}</Text>
                </Pressable>
              );
            })}
            {tab === 'upcoming' && locations.length > 1 && (
              <Pressable track="events_location"
                style={({ pressed }) => [styles.filter, styles.location, activeLocation && styles.filterOn, pressed && styles.pressedChip]}
                onPress={() => setChoosingLocation(true)}
                accessibilityRole="button"
                accessibilityLabel={`Location: ${activeLocation ?? 'All locations'}`}
              >
                <Text style={[styles.filterText, activeLocation && styles.filterTextOn]} numberOfLines={1}>
                  {activeLocation ?? 'Anywhere'}
                </Text>
                <ChevronDown size={13} color={activeLocation ? colors.onInk : colors.text} />
              </Pressable>
            )}
          </View>
        )}
      </View>

      {section === 'places' && (
        <View style={styles.flex}>
          {features.places ? (
            <PlacesView paddingBottom={paddingBottom} onOpen={(p) => navigation.navigate('PlaceDetail', { placeId: p.place_id })} />
          ) : (
            <Text style={styles.note}>Coming soon</Text>
          )}
        </View>
      )}
      <View style={[styles.flex, section === 'places' && styles.hidden]}>
        <ScrollView
          contentContainerStyle={{ paddingBottom }}
          refreshControl={<RefreshControl {...hiddenRefreshIndicatorProps} refreshing={refreshing} onRefresh={handleRefresh} />}
        >
          {events === null && !error && <Text style={styles.note}>Loading events…</Text>}
          {error && (
            <View>
              <Text style={[styles.note, styles.error]} accessibilityLiveRegion="polite">{error}</Text>
              <Button track="try_again" label="Try again" variant="secondary" small onPress={handleRefresh} loading={refreshing} style={styles.retry} />
            </View>
          )}
          {registerError && <Text style={[styles.note, styles.error]}>{registerError}</Text>}

          {events !== null && tab === 'upcoming' && (
            <>
              {featured && (
                <View style={styles.featureSection}>
                  <Text style={styles.label}>{featuredLabel}</Text>
                  <Pressable track="featured_event_open"
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('EventDetail', { eventId: featured.event_id })}
                    style={({ pressed }) => [styles.featureCard, pressed && styles.featurePressed]}
                  >
                    <View style={styles.featureTop}>
                      <View style={styles.flex}>
                        <Text style={styles.featureTitle}>{featured.name}</Text>
                        <Text style={styles.featureMeta}>
                          {[featured.venue, new Date(featured.starts_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')}
                        </Text>
                        <Text style={styles.featureMeta}>
                          {[
                            featured.registration_status === 'CHECKED_IN' ? 'Checked in' : 'Seat reserved',
                            typeof featured.attendee_count === 'number' ? `${featured.attendee_count.toLocaleString()} going` : null,
                          ].filter(Boolean).join(' · ')}
                          {isEventLive(featured, now) && typeof featured.live_count === 'number' && featured.live_count > 0 && (
                            <Text style={styles.featureLive}>{`  ● ${featured.live_count.toLocaleString()} live`}</Text>
                          )}
                        </Text>
                      </View>
                    </View>
                    <Pressable track="featured_event_action"
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.featureButton, pressed && styles.featurePressed]}
                      onPress={() => canScan(featured, Date.now())
                        ? navigation.navigate('CheckInScan', { eventId: featured.event_id })
                        : navigation.navigate('EventDetail', { eventId: featured.event_id })}
                    >
                      <Text style={styles.featureButtonText}>{canScanFeatured ? 'Check in at the door' : 'View event'}</Text>
                    </Pressable>
                  </Pressable>
                </View>
              )}
              {(otherRegistered.length > 0 || open.length > 0) && <Text style={styles.label}>{otherRegistered.length ? 'COMING UP' : 'OPEN FOR REGISTRATION'}</Text>}
              {otherRegistered.map(renderEvent)}
              {open.map(renderEvent)}
              {!featured && otherRegistered.length === 0 && open.length === 0 && !error && <Text style={styles.note}>No upcoming events yet. New ones will appear here.</Text>}
            </>
          )}

          {features.hosting && tab === 'hosting' && (
            <HostingTab
              onCreate={() => navigation.navigate('HostEvent')}
              onOpen={(eventId) => navigation.navigate('HostedEvent', { eventId })}
            />
          )}

          {tab === 'past' && (
            <>
              {past.length > 0 && <Text style={styles.label}>PAST EVENTS</Text>}
              {past.map(renderEvent)}
              {historyError && <Text style={[styles.note, styles.error]} accessibilityLiveRegion="polite">{historyError}</Text>}
              {historyLoading && past.length === 0 && <Text style={styles.note}>Loading event history…</Text>}
              {memberHistory && past.length === 0 && !historyLoading && !historyError && <Text style={styles.note}>No past events to show.</Text>}
              {memberHistory?.nextCursor && <Button track="load_more_history" label="Load more" variant="secondary" small loading={historyLoading} onPress={() => void loadHistory(memberHistory.nextCursor)} />}
              {historyError && !historyLoading && !memberHistory?.nextCursor && <Button track="retry_history" label="Refresh history" variant="secondary" small onPress={() => void loadHistory()} />}
            </>
          )}
        </ScrollView>
        <OlgaRefreshIndicator refreshing={refreshing} />
      </View>

      <Modal visible={choosingLocation} transparent animationType="fade" onRequestClose={() => setChoosingLocation(false)}>
        <Pressable track="close" style={styles.backdrop} onPress={() => setChoosingLocation(false)} accessibilityLabel="Close">
          <Pressable track={null} style={[styles.menu, { marginTop: 64 + topInset }]}>
            <ScrollView style={styles.menuScroll}>
              {locations.length === 0 && (
                <View style={styles.menuEmpty}>
                  <Text style={[styles.menuText, styles.menuTextActive]}>No locations yet</Text>
                  <Text style={styles.menuHint}>They'll appear here as events are added.</Text>
                </View>
              )}
              {locations.length > 0 && [null, ...locations].map((option) => {
                const selected = option === activeLocation;
                return (
                  <Pressable track="events_location_pick"
                    key={option ?? 'all'}
                    style={styles.menuRow}
                    onPress={() => {
                      setLocation(option);
                      setChoosingLocation(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.menuText, selected && styles.menuTextActive]}>{option ?? 'All locations'}</Text>
                    {selected && <Check size={16} color={colors.text} strokeWidth={2.6} />}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    container: { flex: 1, backgroundColor: colors.surface },
    top: { marginBottom: 8 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    scan: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    locationButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: 190,
      minHeight: 40,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.outline,
    },
    locationText: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
    hidden: { display: 'none' },
    segment: { flexDirection: 'row', marginHorizontal: 20, marginTop: 12, padding: 3, borderRadius: 12, backgroundColor: colors.accentFill },
    segmentItem: { flex: 1, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
    segmentOn: { backgroundColor: colors.bg, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
    segmentText: { fontSize: 13.5, color: colors.muted },
    segmentTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
    filters: { flexDirection: 'row', gap: 6, paddingHorizontal: 20, paddingTop: 10 },
    filter: { height: 30, paddingHorizontal: 13, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    filterOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    filterText: { fontSize: 13, color: colors.text },
    filterTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.onInk },
    pressedChip: { opacity: 0.7 },
    tab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', minHeight: touchTarget + 9 },
    tabText: { fontSize: 15, color: colors.muted, paddingBottom: 12 },
    tabTextActive: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
    featureSection: { marginTop: 4 },
    label: { fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 0.8, fontWeight: semibold, color: colors.muted, paddingHorizontal: 20, marginTop: 14, marginBottom: 6 },
    featureCard: { marginHorizontal: 20, backgroundColor: colors.ink, borderRadius: 16, padding: 14, gap: 12 },
    featureTop: { flexDirection: 'row', gap: 12 },
    featureTitle: { fontFamily: fonts.bodyBold, color: colors.onInk, fontSize: 16.5, lineHeight: 21, fontWeight: semibold },
    featureMeta: { color: colors.onInk, opacity: 0.8, fontSize: 12.5, lineHeight: 17, marginTop: 3 },
    featureLive: { color: colors.liveFill, opacity: 1, fontFamily: fonts.bodyBold, fontWeight: semibold },
    // White on the dark card in every theme and colour, so it always reads as the action.
    featureButton: { backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', height: 40, borderRadius: 20, paddingHorizontal: 12 },
    featureButtonText: { fontFamily: fonts.bodyBold, color: '#0F1419', fontSize: 14, fontWeight: semibold, textAlign: 'center' },
    featurePressed: { opacity: 0.85 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginHorizontal: 20,
      marginBottom: 8,
      padding: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.outline,
      borderRadius: 14,
      backgroundColor: colors.bg,
    },
    rowPressed: { opacity: 0.7 },
    h3: { fontFamily: fonts.bodyBold, fontSize: 14, lineHeight: 19, fontWeight: semibold, color: colors.text },
    where: { fontSize: 12.5, lineHeight: 17, color: colors.muted, marginTop: 1 },
    fit: { fontFamily: fonts.bodyBold, fontSize: 12.5, lineHeight: 17, fontWeight: semibold, color: colors.positive, marginTop: 2 },
    fitPast: { color: colors.muted, fontFamily: undefined, fontWeight: undefined },
    tag: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: colors.positiveSoft },
    tagGoing: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.positive },
    tagButton: { height: 28, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
    tagButtonText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.onInk },
    tagPast: { fontSize: 11.5, color: colors.muted },
    tagFull: { height: 28, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
    tagFullText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.muted },
    fewSeats: { fontFamily: fonts.bodyBold, fontSize: 12, lineHeight: 17, fontWeight: semibold, color: colors.danger, marginTop: 2 },
    olgo: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 34, paddingHorizontal: 13, borderRadius: 10, backgroundColor: colors.accent },
    olgoText: { fontFamily: fonts.bodyBold, fontSize: 13.5, fontWeight: semibold, color: colors.onBrand },
    location: { flexDirection: 'row', gap: 4, maxWidth: 160 },
    note: { fontSize: 13, color: colors.muted, paddingHorizontal: 20, paddingVertical: 14 },
    error: { color: colors.danger },
    retry: { marginHorizontal: 20 },
    backdrop: { flex: 1, backgroundColor: 'rgba(23,19,16,0.25)', alignItems: 'flex-end', paddingHorizontal: 20 },
    menu: {
      minWidth: 220,
      maxWidth: 300,
      maxHeight: 360,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.line,
      paddingVertical: 6,
    },
    menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44, paddingHorizontal: 16 },
    menuText: { flexShrink: 1, fontSize: 14, color: colors.text },
    menuTextActive: { fontFamily: fonts.bodyBold, fontWeight: semibold },
    // As tall as its rows, up to the menu's maxHeight.
    menuScroll: { flexGrow: 0 },
    menuEmpty: { paddingHorizontal: 16, paddingVertical: 10, gap: 4 },
    menuHint: { fontSize: 12, lineHeight: 18, color: colors.muted },
  });
