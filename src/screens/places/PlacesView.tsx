import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { categoryLabel, Place, PLACE_CATEGORIES, PlaceCategory, placesApi, placesAreSample } from '../../api/places';
import { VenuePicture } from '../../components/VenuePicture';
import { Pressable } from '../../components/Pressable';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

// Events → Places: venues where members meet (by category for the sample).
export function PlacesView({ onOpen, paddingBottom }: { onOpen: (place: Place) => void; paddingBottom: number }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState<PlaceCategory | 'ALL'>('ALL');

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
  const shown = (places ?? []).filter((p) => category === 'ALL' || p.category === category);

  return (
    <ScrollView contentContainerStyle={{ paddingBottom }}>
      {/* Real venues have no category yet, so the chips only show for the sample. */}
      {sample && (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {PLACE_CATEGORIES.map((c) => {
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
          accessibilityLabel={`${p.name}, ${categoryLabel(p.category)}, ${p.area}. ${p.members_here} members here`}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <VenuePicture venueId={p.place_id} tones={p.tones} style={styles.pic} />
          <View style={styles.body}>
            <Text style={styles.name}>{p.name}</Text>
            <Text style={styles.sub}>
              {[categoryLabel(p.category), p.area].filter(Boolean).join(' · ')}
            </Text>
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
