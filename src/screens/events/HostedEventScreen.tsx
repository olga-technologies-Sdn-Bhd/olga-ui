import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CalendarCheck, CalendarX } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { HostedEvent } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { useEvents } from '../../context/EventsContext';
import { dayLabel, durationLabel, formFrom, hostedState, hostingError, STATE_LABELS, timeLabel } from '../../events/hosting';
import { EventsStackParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<EventsStackParamList, 'HostedEvent'>;

// The host's page for one of their events: publish it, edit it or cancel it.
export function HostedEventScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { eventId } = route.params;
  const { refresh: refreshEvents } = useEvents();
  const [event, setEvent] = useState<HostedEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'publish' | 'cancel' | null>(null);
  // One key per action on this version of the event, kept for retries.
  const keys = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    try {
      setEvent(await coreApi.getHostedEvent(eventId));
    } catch (e) {
      setError(hostingError(e));
    }
  }, [eventId]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function act(action: 'publish' | 'cancel') {
    if (!event || busy) return;
    const id = `${action}:${event.e_tag}`;
    const key = keys.current.get(id) ?? newIdempotencyKey();
    keys.current.set(id, key);
    setBusy(action);
    setError(null);
    try {
      const call = action === 'publish' ? coreApi.publishHostedEvent : coreApi.cancelHostedEvent;
      setEvent(await call(eventId, event.e_tag, key));
      refreshEvents();
    } catch (e) {
      setError(hostingError(e));
      load();
    } finally {
      setBusy(null);
    }
  }

  function confirmPublish() {
    showDialog('Publish this event?', 'Everyone on Ol-ga will be able to see it and register.', [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Publish', onPress: () => act('publish') },
    ], { icon: CalendarCheck });
  }

  function confirmCancel() {
    showDialog('Cancel this event?', 'It will disappear from Events and people who registered will be told. This can’t be undone.', [
      { text: 'Keep event', style: 'cancel' },
      { text: 'Cancel event', style: 'destructive', onPress: () => act('cancel') },
    ], { icon: CalendarX });
  }

  const state = event ? hostedState(event) : null;
  const form = event ? formFrom(event) : null;
  const taken = event?.attendee_count ?? 0;

  return (
    <Screen contentStyle={styles.content}>
      <BackHeader onBack={() => navigation.goBack()} title="Your event" />
      {!event || !form || !state ? (
        <Text style={styles.note}>{error ?? 'Loading…'}</Text>
      ) : (
        <>
          <View style={styles.head}>
            <View style={[styles.badge, state === 'published' && styles.badgeLive, state === 'cancelled' && styles.badgeOff]}>
              <Text style={[styles.badgeText, state === 'published' && styles.badgeTextLive, state === 'cancelled' && styles.badgeTextOff]}>{STATE_LABELS[state]}</Text>
            </View>
            <Text style={styles.title}>{event.name}</Text>
            <Text style={styles.sub}>
              {[form.day && dayLabel(form.day), form.time !== null && timeLabel(form.time), durationLabel(form.duration)].filter(Boolean).join(' · ')}
            </Text>
            {!!(event.venue || event.custom_venue_text) && <Text style={styles.sub}>{event.venue || event.custom_venue_text}</Text>}
          </View>
          {!!event.description && <Text style={styles.description}>{event.description}</Text>}
          {state !== 'draft' && (
            <View style={styles.stat}>
              <Text style={styles.statTitle}>
                {event.capacity ? `${taken} of ${event.capacity} seats taken` : `${taken} ${taken === 1 ? 'person' : 'people'} registered`}
              </Text>
            </View>
          )}
          {state === 'draft' && <Text style={styles.note}>Only you can see this until you publish it.</Text>}
          {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
          {state === 'draft' && <Button track="host_publish" label="Publish" onPress={confirmPublish} loading={busy === 'publish'} disabled={busy !== null} />}
          {(state === 'draft' || state === 'published') && (
            <Button track="host_edit" label="Edit" variant="ghost" onPress={() => navigation.navigate('HostEvent', { eventId })} disabled={busy !== null} />
          )}
          {state === 'published' && (
            <Button track="host_cancel" label="Cancel event" variant="ghost" labelColor={colors.danger} onPress={confirmCancel} loading={busy === 'cancel'} disabled={busy !== null} />
          )}
        </>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { gap: 14 },
    head: { gap: 5 },
    badge: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, backgroundColor: colors.surface2 },
    badgeLive: { backgroundColor: colors.positiveSoft },
    badgeOff: { backgroundColor: colors.surface2 },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.muted },
    badgeTextLive: { color: colors.positive },
    badgeTextOff: { color: colors.danger },
    title: { fontFamily: fonts.headingExtraBold, fontSize: 22, lineHeight: 28, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 13, lineHeight: 18, color: colors.muted },
    description: { fontSize: 13.5, lineHeight: 19, color: colors.text },
    stat: { padding: 14, borderRadius: radius.md, backgroundColor: colors.ink },
    statTitle: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.onInk },
    note: { fontSize: 13, color: colors.muted },
    error: { color: colors.danger, fontSize: typeSize.supporting },
  });
