import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Place, PLACE_CATEGORIES, placeKind, placesApi, placesAreSample, placeWhere } from '../../api/places';
import { VenuePicture } from '../../components/VenuePicture';
import { Pressable } from '../../components/Pressable';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

// Events → Places: venues where members meet, filtered by type (the venues'
// own types; the sample's categories in the preview).
export function PlacesView({ onOpen, paddingBottom }: { onOpen: (place: Place) => void; paddingBottom: number }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  // 'ALL', a sample category key, or a venue type in lower case.
  const [category, setCategory] = useState<string>('ALL');

  useEffect(() => {
    let live = true;
    placesApi
      .listPlaces()
      .then((list) => live && setPlaces(list))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const sample = placesAreSample();
  // Real venues: one chip per type admins entered (as first written), shown once there are two.
  const types = sample
    ? []
    : (places ?? []).map((p) => p.type).filter((t, i, all): t is string => !!t && all.findIndex((x) => x?.toLowerCase() === t.toLowerCase()) === i);
  const chips = sample ? PLACE_CATEGORIES : types.length > 1 ? [{ key: 'ALL', label: 'All' }, ...types.map((t) => ({ key: t.toLowerCase(), label: t }))] : [];
  const shown = (places ?? []).filter((p) => category === 'ALL' || (sample ? p.category === category : p.type?.toLowerCase() === category));

  return (
    <ScrollView contentContainerStyle={{ paddingBottom }}>
      {chips.length > 0 && (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {chips.map((c) => {
          const on = c.key === category;
          return (
            <Pressable
              key={c.key}
              track="places_category"
              onPress={() => setCategory(c.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      )}

      {places !== null && sample && <Text style={styles.preview}>Preview: sample places until Ol-ga partner venues go live.</Text>}
      {places === null && !failed && <Text style={styles.note}>Loading places…</Text>}
      {failed && <Text style={styles.note}>Couldn't load places. Pull down to try again.</Text>}
      {places !== null && shown.length === 0 && <Text style={styles.note}>No places here yet.</Text>}

      {shown.map((p) => (
        <Pressable
          key={p.place_id}
          track="place_open"
          onPress={() => onOpen(p)}
          accessibilityRole="button"
          accessibilityLabel={`${p.name}, ${placeKind(p)}, ${placeWhere(p)}. ${p.members_here} members here`}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <VenuePicture venueId={p.place_id} tones={p.tones} style={styles.pic} />
          <View style={styles.body}>
            <Text style={styles.name}>{p.name}</Text>
            <Text style={styles.sub}>{placeKind(p)}</Text>
            {!!placeWhere(p) && <Text style={styles.sub}>{placeWhere(p)}</Text>}
            <View style={styles.metaRow}>
              {p.members_here > 0 && (
                <>
                  <View style={styles.dot} />
                  <Text style={styles.here}>{p.members_here} {p.members_here === 1 ? 'member' : 'members'} here</Text>
                </>
              )}
              {!!p.offer && <Text style={[styles.offer, p.members_here === 0 && styles.offerOnly]} numberOfLines={1}>{p.offer}</Text>}
            </View>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    chips: { gap: 6, paddingHorizontal: 20, paddingVertical: 10 },
    chip: { height: 32, paddingHorizontal: 13, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    chipText: { fontSize: 13, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.onInk },
    pressed: { opacity: 0.7 },
    preview: { fontSize: 11.5, color: colors.muted, paddingHorizontal: 20, paddingBottom: 4 },
    note: { fontSize: 13, color: colors.muted, paddingHorizontal: 20, paddingVertical: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pic: { width: 64, height: 64, borderRadius: 12 },
    body: { flex: 1, gap: 2 },
    name: { fontFamily: fonts.bodyBold, fontSize: 14.5, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 12.5, color: colors.muted },
    metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: 1 },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.positive },
    here: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
    offer: { flexShrink: 1, fontSize: 12, color: colors.muted, marginLeft: 6 },
    offerOnly: { marginLeft: 0 },
  });
