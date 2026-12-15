import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { CompositeScreenProps, useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, ChevronDown } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Modal, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SlidingUnderline } from '../../components/SlidingUnderline';
import { Pressable } from '../../components/Pressable';
import { ApiError } from '../../api/client';
import { CoreEvent } from '../../api/core';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { DateBlock } from '../../components/DateBlock';
import { hiddenRefreshIndicatorProps, OlgaRefreshIndicator } from '../../components/OlgaRefreshIndicator';
import { usePullToRefresh, useTabContentBottom, useTopInset } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { checkInWindow } from '../../events/checkInCode';
import { EventsStackParamList, MainTabParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';
import { usePollWhileFocused } from '../../utils/usePollWhileFocused';

type Props = CompositeScreenProps<
  NativeStackScreenProps<EventsStackParamList, 'Events'>,
  BottomTabScreenProps<MainTabParamList>
>;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type Tab = 'upcoming' | 'past';

export function isEventLive(event: CoreEvent, now = Date.now()) {
  return new Date(event.starts_at).getTime() <= now && now < new Date(event.ends_at).getTime();
}

// Show the member's current or next reservation first, followed by the
// registered and open event lists.
export function EventsScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const paddingBottom = useTabContentBottom();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const { name } = useAuth();
  const { events, error, refresh, refreshIfStale, register } = useEvents();
  const { refreshing, handleRefresh } = usePullToRefresh(refresh);
  const [tab, setTab] = useState<Tab>('upcoming');
  // null = all locations.
  const [location, setLocation] = useState<string | null>(null);
  const [choosingLocation, setChoosingLocation] = useState(false);
  const [registering, setRegistering] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const initial = (name?.trim()[0] ?? '?').toUpperCase();

  // Refetch whenever the screen comes into focus (e.g. back from a register).
  useFocusEffect(
    useCallback(() => {
      refreshIfStale(); // at most every ~30 s; pull to refresh forces it
    }, [refreshIfStale])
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
  const locations = [...new Set(all.map((e) => e.venue?.trim()).filter((v): v is string => Boolean(v)))].sort();
  // A venue can disappear from the list (event unpublished): fall back to all.
  const activeLocation = location && locations.includes(location) ? location : null;
  const list = activeLocation ? all.filter((e) => e.venue?.trim() === activeLocation) : all;
  const upcoming = list.filter((e) => new Date(e.ends_at).getTime() > now);
  // Most recent first.
  const past = list.filter((e) => new Date(e.ends_at).getTime() <= now).reverse();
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
    const isPast = new Date(event.ends_at).getTime() <= now;
    const start = new Date(event.starts_at);
    const live = isEventLive(event, now) && typeof event.live_count === 'number' && event.live_count > 0;
    const attending =
      typeof event.attendee_count === 'number'
        ? `${event.attendee_count.toLocaleString('en-US')} ${event.attendee_count === 1 ? 'member' : 'members'} ${isPast ? 'attended' : 'attending'}`
        : null;
    return (
      <Pressable track="event_open"
        key={event.event_id}
        style={styles.row}
        onPress={() => navigation.navigate('EventDetail', { eventId: event.event_id })}
        accessibilityRole="button"
        accessibilityLabel={event.name}
      >
        <DateBlock iso={event.starts_at} />
        <View style={styles.flex}>
          <Text style={styles.h3}>
            {event.name}
          </Text>
          <Text style={styles.where}>{[WEEKDAYS[start.getDay()], event.venue].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.stat}>
            {mine && !isPast && (
              <Text style={styles.registered}>
                <Check size={13} color={colors.positive} strokeWidth={3} /> Registered
              </Text>
            )}
            {mine && !isPast && (live || attending) ? ' · ' : ''}
            {live && <Text style={styles.live}>● {event.live_count} live</Text>}
            {live && attending ? ' · ' : ''}
            {attending}
          </Text>
          {!mine && !isPast && (
            <Button track="register"
              label="Register"
              variant="ghost"
              small
              style={styles.register}
              loading={registering === event.event_id}
              onPress={() => handleRegister(event.event_id)}
            />
          )}
        </View>
      </Pressable>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.top, { paddingTop: 12 + topInset }]}>
        <View style={styles.header}>
          <Text style={styles.title}>Events</Text>
          <Pressable track="events_location"
            style={styles.locationButton}
            onPress={() => setChoosingLocation(true)}
            accessibilityRole="button"
            accessibilityLabel={`Location: ${activeLocation ?? 'All locations'}`}
          >
            <Text style={styles.locationText} numberOfLines={1}>
              {activeLocation ?? 'All locations'}
            </Text>
            <ChevronDown size={16} color={colors.text} />
          </Pressable>
          <Pressable track="your_account"
            onPress={() => navigation.navigate('HomeTab', { screen: 'Profile' })}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Your account"
          >
            <Avatar own initials={initial} size="sm" dark />
          </Pressable>
        </View>

        <View style={styles.tabs}>
          {(['upcoming', 'past'] as const).map((key) => {
            const active = tab === key;
            return (
              <Pressable track="events_tab"
                key={key}
                style={styles.tab}
                onPress={() => setTab(key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{key === 'upcoming' ? 'For you' : 'Past'}</Text>
              </Pressable>
            );
          })}
          <SlidingUnderline count={2} index={tab === 'upcoming' ? 0 : 1} lineWidth={56} color={colors.selected} />
        </View>
      </View>

      <View style={styles.flex}>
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
                  <Text style={styles.featureLabel}>{featuredLabel}</Text>
                  <View style={styles.featureCard}>
                    <Pressable track="featured_event_open" accessibilityRole="button" onPress={() => navigation.navigate('EventDetail', { eventId: featured.event_id })}>
                      <Text style={styles.featureTitle}>{featured.name}</Text>
                      <Text style={styles.featureMeta}>
                        {[featured.venue, new Date(featured.starts_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }), featured.registration_status === 'CHECKED_IN' ? 'Checked in' : 'Seat reserved'].filter(Boolean).join(' · ')}
                      </Text>
                      {typeof featured.attendee_count === 'number' && (
                        <Text style={styles.featureMeta}>{featured.attendee_count.toLocaleString()} attending</Text>
                      )}
                      {isEventLive(featured, now) && typeof featured.live_count === 'number' && featured.live_count > 0 && (
                        <Text style={styles.featureLive}>● {featured.live_count.toLocaleString()} live</Text>
                      )}
                    </Pressable>
                    <Pressable track="featured_event_action"
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.featureButton, pressed && styles.featurePressed]}
                      onPress={() => canScan(featured, Date.now())
                        ? navigation.navigate('CheckInScan', { eventId: featured.event_id })
                        : navigation.navigate('EventDetail', { eventId: featured.event_id })}
                    >
                      <Text style={styles.featureButtonText}>{canScanFeatured ? 'Check in at the door' : 'View event'}</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {otherRegistered.length > 0 && (
                <>
                  <Text style={styles.section}>Registered</Text>
                  {otherRegistered.map(renderEvent)}
                </>
              )}
              <Text style={styles.section}>Open for registration</Text>
              {open.length > 0 ? open.map(renderEvent) : !error && <Text style={styles.note}>No events are open for registration.</Text>}
            </>
          )}

          {events !== null && tab === 'past' && (
            <>
              {past.map(renderEvent)}
              {past.length === 0 && !error && <Text style={styles.note}>No past events to show.</Text>}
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
    tabs: { flexDirection: 'row', marginTop: 6, borderBottomWidth: 1, borderBottomColor: colors.line },
    tab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', minHeight: touchTarget + 9 },
    tabText: { fontSize: 15, color: colors.muted, paddingBottom: 12 },
    tabTextActive: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
    featureSection: { marginHorizontal: 20, marginTop: 8, gap: 8 },
    featureLabel: { color: colors.accent, fontSize: 11.5, fontWeight: semibold, letterSpacing: 0.5 },
    featureCard: { backgroundColor: colors.ink, borderRadius: radius.lg, padding: 18, gap: 14 },
    featureTitle: { color: colors.onInk, fontSize: 20, fontWeight: semibold },
    featureMeta: { color: colors.onInk, opacity: 0.8, fontSize: 13, marginTop: 6 },
    featureLive: { color: colors.onInk, fontSize: 13, fontWeight: semibold, marginTop: 6 },
    // White on the dark card in every theme and colour, so it always reads as the action.
    featureButton: { backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', minHeight: 52, borderRadius: radius.md, paddingHorizontal: 12 },
    featureButtonText: { color: '#0F1419', fontSize: 15, fontWeight: semibold, textAlign: 'center' },
    featurePressed: { opacity: 0.85 },
    section: { fontFamily: fonts.bodyBold, fontSize: typeSize.section, fontWeight: semibold, color: colors.text, paddingHorizontal: 20, marginTop: 16 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginHorizontal: 20,
      marginTop: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radius.lg,
    },
    register: { alignSelf: 'flex-start', marginTop: 8 },
    h3: { fontFamily: fonts.bodyBold, fontSize: 15, lineHeight: 20, fontWeight: semibold, color: colors.text },
    where: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, marginTop: 2 },
    stat: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted, marginTop: 2 },
    // Green text token, never the green fill colour.
    registered: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.positive },
    live: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.positive },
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
