import { features } from '../../config/features';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CalendarClock, ChevronLeft, CircleCheck, MapPin, Star, UtensilsCrossed } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Place, placeKind, placesApi, placeWhere } from '../../api/places';
import { showDialog } from '../../components/DialogHost';
import { VenuePicture } from '../../components/VenuePicture';
import { Pressable } from '../../components/Pressable';
import { useTabContentBottom, useTopInset } from '../../components/Screen';
import { EventsStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<EventsStackParamList, 'PlaceDetail'>;

const PERK_ICONS = [UtensilsCrossed, Star, CircleCheck];

// A place: what it is, where it is, who's there now, events held there, and
// hosting an event. (No table reservations until Ol-ga has a booking flow.)
export function PlaceDetailScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const paddingBottom = useTabContentBottom();
  const [place, setPlace] = useState<Place | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    placesApi
      .getPlace(route.params.placeId)
      .then((p) => live && setPlace(p))
      .catch(() => live && setPlace(null));
    return () => {
      live = false;
    };
  }, [route.params.placeId]);

  const soon = (what: string) =>
    showDialog(`${what} opens soon`, 'Booking tables and hosting events at Ol-ga places is coming in a later update.', undefined, { icon: CalendarClock });

  const back = (
    <Pressable track="back" onPress={() => navigation.goBack()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={[styles.back, { top: topInset + 8 }]}>
      <ChevronLeft size={26} color="#FFFFFF" strokeWidth={2.4} />
    </Pressable>
  );

  if (!place) {
    return (
      <View style={[styles.page, styles.center]}>
        {back}
        <Text style={styles.note}>{place === undefined ? 'Loading…' : 'This place is no longer available.'}</Text>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={{ paddingBottom: paddingBottom + 76 }}>
        <VenuePicture venueId={place.place_id} tones={place.tones} style={{ ...styles.hero, height: 230 + topInset }} glow={1.15} shade />
        <View style={styles.body}>
          {place.partner && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>Ol-ga partner</Text>
            </View>
          )}
          <Text style={styles.title}>{place.name}</Text>
          <Text style={styles.sub}>{[placeKind(place, false), placeWhere(place)].filter(Boolean).join(' · ')}</Text>
          {!!place.description && <Text style={styles.description}>{place.description}</Text>}

          {place.members_here > 0 ? (
            <View style={styles.here}>
              <View style={styles.flex}>
                <Text style={styles.hereTitle}>{`${place.members_here} ${place.members_here === 1 ? 'member' : 'members'} here now`}</Text>
                <Text style={styles.hereSub}>Go Live turns on when you arrive</Text>
              </View>
              <View style={styles.liveDot} />
            </View>
          ) : (
            <Text style={styles.quiet}>Nobody live here right now</Text>
          )}

          {place.perks.map((perk, i) => {
            const Icon = PERK_ICONS[i % PERK_ICONS.length];
            return (
              <View key={perk} style={styles.perk}>
                <Icon size={17} color={colors.text} strokeWidth={1.9} />
                <Text style={styles.perkText}>{perk}</Text>
              </View>
            );
          })}

          {(!!place.address || (place.cuisines?.length ?? 0) > 0) && (
            <>
              <Text style={styles.label}>ABOUT</Text>
              {(place.cuisines?.length ?? 0) > 0 && (
                <View style={styles.perk}>
                  <UtensilsCrossed size={17} color={colors.text} strokeWidth={1.9} />
                  <Text style={styles.perkText}>{place.cuisines!.join(', ')}</Text>
                </View>
              )}
              {!!place.address && (
                <View style={styles.perk}>
                  <MapPin size={17} color={colors.text} strokeWidth={1.9} />
                  <Text style={styles.perkText} selectable>
                    {[place.address, placeWhere(place)].filter(Boolean).join(', ')}
                  </Text>
                </View>
              )}
            </>
          )}

          {!place.place_id.startsWith('plc_') && <Text style={styles.label}>EVENTS HERE</Text>}
          {!place.place_id.startsWith('plc_') && place.events_here.length === 0 && <Text style={styles.quiet}>No events coming up here yet.</Text>}
          {place.events_here.length > 0 && (
            <>
              {place.place_id.startsWith('plc_') && <Text style={styles.label}>EVENTS HERE</Text>}
              {place.events_here.map((e) =>
                e.event_id ? (
                  <Pressable track="place_event_open" key={e.event_id} onPress={() => navigation.navigate('EventDetail', { eventId: e.event_id! })} accessibilityRole="button" hitSlop={4}>
                    <Text style={[styles.event, styles.eventLink]}>
                      {e.name} · {e.when}
                    </Text>
                  </Pressable>
                ) : (
                  <Text key={e.name} style={styles.event}>
                    {e.name} · {e.when}
                  </Text>
                ),
              )}
            </>
          )}
          {place.place_id.startsWith('plc_') && <Text style={styles.meta}>Sample place for preview</Text>}
        </View>
      </ScrollView>

      {features.hosting && (
        <View style={[styles.actions, { bottom: paddingBottom - 8 }]}>
          <Pressable track="place_host" onPress={() => (!place.place_id.startsWith('plc_') ? navigation.navigate('HostEvent', { venueId: place.place_id }) : soon('Hosting'))} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.btnInk, pressed && styles.pressed]}>
            <Text style={styles.btnInkText}>{place.place_id.startsWith('plc_') ? 'Hosting unavailable' : 'Host here'}</Text>
          </Pressable>
        </View>
      )}
      {back}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.bg },
    center: { alignItems: 'center', justifyContent: 'center' },
    flex: { flex: 1 },
    note: { fontSize: 13, color: colors.muted },
    back: { position: 'absolute', left: 10, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    hero: { width: '100%' },
    body: { paddingHorizontal: 20, paddingTop: 14, gap: 10 },
    badge: { alignSelf: 'flex-start', marginTop: -32, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: '#FFFFFF' },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 10.5, fontWeight: semibold, color: '#0F1419' },
    title: { fontFamily: fonts.headingExtraBold, fontSize: 22, fontWeight: semibold, color: colors.text, marginTop: 6 },
    sub: { fontSize: 13, color: colors.muted, marginTop: -6 },
    description: { fontSize: 14, lineHeight: 20, color: colors.text },
    here: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, backgroundColor: colors.positiveSoft, marginVertical: 4 },
    hereTitle: { fontFamily: fonts.bodyBold, fontSize: 13.5, fontWeight: semibold, color: colors.positive },
    hereSub: { fontSize: 12, color: colors.positive, opacity: 0.85 },
    quiet: { fontSize: 13, color: colors.muted, marginVertical: 6 },
    liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.positive },
    perk: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
    perkText: { flex: 1, fontSize: 13.5, lineHeight: 19, color: colors.text },
    label: { fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 0.8, fontWeight: semibold, color: colors.muted, marginTop: 8 },
    event: { fontFamily: fonts.bodyBold, fontSize: 13.5, fontWeight: semibold, color: colors.text, marginTop: -4 },
    eventLink: { color: '#1D9BF0' },
    meta: { fontSize: 11.5, color: colors.muted, marginTop: 6 },
    actions: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', gap: 10 },
    btn: { flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
    btnInk: { backgroundColor: colors.ink },
    btnInkText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.onInk },
    pressed: { opacity: 0.7 },
  });
