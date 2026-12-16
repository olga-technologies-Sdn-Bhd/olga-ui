import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { coreApi } from '../../api/core';
import type { HostedEvent } from '../../api/types';
import { Button } from '../../components/Button';
import { DateBlock } from '../../components/DateBlock';
import { Pressable } from '../../components/Pressable';
import { hostedState, hostingError, STATE_LABELS } from '../../events/hosting';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

// Events → Hosting: the member's own events, newest first.
export function HostingTab({ onCreate, onOpen }: { onCreate: () => void; onOpen: (eventId: string) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [events, setEvents] = useState<HostedEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      coreApi.getHostedEvents().then(
        (list) => {
          if (!active) return;
          setEvents([...list].sort((a, b) => new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime()));
          setError(null);
        },
        (e) => active && setError(hostingError(e)),
      );
      return () => {
        active = false;
      };
    }, []),
  );

  return (
    <View style={styles.box}>
      {events === null && <Text style={styles.note}>{error ?? 'Loading your events…'}</Text>}
      {events?.length === 0 && <Text style={styles.note}>Events you host appear here.</Text>}
      {events?.map((event) => {
        const state = hostedState(event);
        return (
          <Pressable track="hosted_event_open"
            key={event.event_id}
            onPress={() => onOpen(event.event_id)}
            accessibilityRole="button"
            accessibilityLabel={`${event.name}, ${STATE_LABELS[state]}`}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <DateBlock iso={event.starts_at} size="sm" ink={state === 'draft' || state === 'published'} outlined={state === 'ended' || state === 'cancelled'} />
            <View style={styles.flex}>
              <Text style={styles.name}>{event.name}</Text>
              {!!(event.venue || event.custom_venue_text) && <Text style={styles.sub}>{event.venue || event.custom_venue_text}</Text>}
            </View>
            <View style={[styles.badge, state === 'published' && styles.badgeLive]}>
              <Text style={[styles.badgeText, state === 'published' && styles.badgeTextLive]}>{STATE_LABELS[state]}</Text>
            </View>
          </Pressable>
        );
      })}
      <Button track="host_new" label="Host an event" variant="secondary" small onPress={onCreate} style={styles.create} />
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    box: { paddingHorizontal: 20, paddingTop: 12, gap: 8 },
    note: { fontSize: 13, color: colors.muted, paddingVertical: 6 },
    row: {
      flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.outline, borderRadius: 14, backgroundColor: colors.bg,
    },
    pressed: { opacity: 0.7 },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, lineHeight: 19, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 12.5, lineHeight: 17, color: colors.muted, marginTop: 1 },
    badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: colors.surface2 },
    badgeLive: { backgroundColor: colors.positiveSoft },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.muted },
    badgeTextLive: { color: colors.positive },
    create: { marginTop: 6 },
  });
