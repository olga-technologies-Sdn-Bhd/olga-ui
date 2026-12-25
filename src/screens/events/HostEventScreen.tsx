import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ChevronDown } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { HostedEvent, HostingVenueOption } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { BottomSheet, SheetChoices } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import {
  dayLabel, dayOptions, durationLabel, durationOptions, emptyForm, formFrom, formProblem, HostForm, hostingError, startOf, timeLabel, timeOptions, toRequest,
} from '../../events/hosting';
import { EventsStackParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<EventsStackParamList, 'HostEvent'>;

const ELSEWHERE = 'elsewhere';

// Create an event to host, or edit one. Saving a new event makes a draft;
// publishing is a separate step on the event's page.
export function HostEventScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const eventId = route.params?.eventId;
  const [form, setForm] = useState<HostForm>(() => emptyForm(route.params?.venueId ?? null));
  const [existing, setExisting] = useState<HostedEvent | null>(null);
  const [venues, setVenues] = useState<HostingVenueOption[]>([]);
  const [sheet, setSheet] = useState<'day' | 'time' | 'venue' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per version of the form, so a retry of the same save isn't a second event.
  const key = useRef(newIdempotencyKey());

  useEffect(() => {
    let active = true;
    coreApi.getHostingVenues().then((list) => active && setVenues(list), () => undefined);
    if (eventId) {
      coreApi.getHostedEvent(eventId).then(
        (event) => {
          if (!active) return;
          setExisting(event);
          setForm(formFrom(event));
        },
        (e) => active && setError(hostingError(e)),
      );
    }
    return () => {
      active = false;
    };
  }, [eventId]);

  function change(patch: Partial<HostForm>) {
    key.current = newIdempotencyKey();
    setError(null);
    setForm((f) => ({ ...f, ...patch }));
  }

  async function save() {
    const problem = formProblem(form);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (existing) {
        await coreApi.updateHostedEvent(existing.event_id, toRequest(form, existing), existing.e_tag, key.current);
        navigation.goBack();
      } else {
        const created = await coreApi.createHostedEvent(toRequest(form), key.current);
        navigation.replace('HostedEvent', { eventId: created.event_id });
      }
    } catch (e) {
      setError(hostingError(e));
      setSaving(false);
    }
  }

  const [hasOverlap, setHasOverlap] = useState(false);
  const start = startOf(form);
  const overlapStart = start?.toISOString();
  const overlapEnd = start ? new Date(start.getTime() + form.duration * 60_000).toISOString() : undefined;
  useEffect(() => {
    setHasOverlap(false);
    if (!form.venueId || !overlapStart || !overlapEnd || (eventId && !existing)) return;
    let active = true;
    coreApi.getHostingVenueOverlap(form.venueId, overlapStart, overlapEnd, eventId).then(
      (result) => { if (active) setHasOverlap(result.has_overlap); },
      () => undefined,
    );
    return () => { active = false; };
  }, [form.venueId, overlapStart, overlapEnd, eventId, existing]);

  const venue = venues.find((v) => v.venue_id === form.venueId);
  const loading = Boolean(eventId && !existing && !error);
  const days = useMemo(() => dayOptions(new Date(), form.day), [form.day]);

  const picker = (label: string, value: string | null, placeholder: string, open: 'day' | 'time' | 'venue') => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable track={`host_pick_${open}`}
        onPress={() => setSheet(open)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ?? placeholder}`}
        style={({ pressed }) => [styles.input, styles.select, pressed && styles.pressed]}
      >
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>{value ?? placeholder}</Text>
        <ChevronDown size={18} color={colors.muted} />
      </Pressable>
    </View>
  );

  return (
    <Screen contentStyle={styles.content}>
      <BackHeader onBack={() => navigation.goBack()} title={eventId ? 'Edit event' : 'Host an event'} />
      {loading ? (
        <Text style={styles.note}>Loading…</Text>
      ) : (
        <>
          <View style={styles.field}>
            <Text style={styles.label}>Name</Text>
            <TextInput
              value={form.name}
              onChangeText={(name) => change({ name })}
              placeholder="Founders coffee"
              placeholderTextColor={colors.muted}
              maxLength={250}
              style={[styles.input, styles.value]}
            />
          </View>
          {picker('Date', form.day ? dayLabel(form.day) : null, 'Choose a date', 'day')}
          {picker('Starts', form.time !== null ? timeLabel(form.time) : null, 'Choose a time', 'time')}
          <View style={styles.field}>
            <Text style={styles.label}>How long</Text>
            <View style={styles.chips}>
              {durationOptions(form.duration).map((d) => {
                const on = d === form.duration;
                return (
                  <Pressable track="host_duration"
                    key={d}
                    onPress={() => change({ duration: d })}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[styles.chip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{durationLabel(d)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {picker('Venue', form.venueId ? venue?.name ?? existing?.venue ?? 'Selected venue' : form.customVenue ? 'Somewhere else' : null, 'Choose a venue (optional)', 'venue')}
          {hasOverlap && (
            <Text style={styles.overlapWarning} accessibilityLiveRegion="polite">Another event overlaps this time at the selected venue. You can still schedule your event.</Text>
          )}
          {!form.venueId && (
            <TextInput
              value={form.customVenue}
              onChangeText={(customVenue) => change({ customVenue })}
              placeholder="Or type the place, e.g. My office, Bangsar"
              placeholderTextColor={colors.muted}
              maxLength={300}
              style={[styles.input, styles.value, styles.attached]}
              accessibilityLabel="Venue name"
            />
          )}
          <View style={styles.field}>
            <Text style={styles.label}>Description (optional)</Text>
            <TextInput
              value={form.description}
              onChangeText={(description) => change({ description })}
              placeholder="What it’s about and who should come"
              placeholderTextColor={colors.muted}
              multiline
              maxLength={2000}
              style={[styles.input, styles.value, styles.multiline]}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Seats (optional)</Text>
            <TextInput
              value={form.seats}
              onChangeText={(seats) => change({ seats })}
              placeholder="No limit"
              placeholderTextColor={colors.muted}
              keyboardType="number-pad"
              maxLength={5}
              style={[styles.input, styles.value]}
            />
          </View>
          {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
          <Button track="host_save" label={eventId ? 'Save changes' : 'Save draft'} onPress={save} loading={saving} disabled={Boolean(eventId && !existing)} />
          {!eventId && <Text style={styles.hint}>Only you can see a draft. You publish it on the next screen.</Text>}
        </>
      )}

      <BottomSheet visible={sheet === 'day'} onClose={() => setSheet(null)} title="Date">
        <SheetChoices
          options={days.map((d) => ({ value: String(d.getTime()), label: dayLabel(d) }))}
          value={form.day ? String(form.day.getTime()) : null}
          onChange={(v) => {
            change({ day: new Date(Number(v)) });
            setSheet(null);
          }}
        />
      </BottomSheet>
      <BottomSheet visible={sheet === 'time'} onClose={() => setSheet(null)} title="Starts">
        <SheetChoices
          options={timeOptions(form.time).filter((t) => t >= 6 * 60 || t === form.time).map((t) => ({ value: String(t), label: timeLabel(t) }))}
          value={form.time !== null ? String(form.time) : null}
          onChange={(v) => {
            change({ time: Number(v) });
            setSheet(null);
          }}
        />
      </BottomSheet>
      <BottomSheet visible={sheet === 'venue'} onClose={() => setSheet(null)} title="Venue">
        <SheetChoices
          options={[
            // Branches of one venue differ by area: "Name · Bangsar, Kuala Lumpur".
            ...venues.map((v) => ({ value: v.venue_id, label: [v.name, [v.details?.locality?.trim(), v.city].filter((x, i, all) => !!x && all.findIndex((y) => y?.toLowerCase() === x.toLowerCase()) === i).join(', ')].filter(Boolean).join(' · ') })),
            { value: ELSEWHERE, label: 'Somewhere else' },
          ]}
          value={form.venueId ?? (form.customVenue ? ELSEWHERE : null)}
          onChange={(v) => {
            change({ venueId: v === ELSEWHERE ? null : v });
            setSheet(null);
          }}
        />
      </BottomSheet>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { gap: 14 },
    field: { gap: 6 },
    label: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.text },
    input: {
      minHeight: touchTarget,
      borderWidth: 1,
      borderColor: colors.outline,
      borderRadius: radius.md,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    attached: { marginTop: -6 },
    select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    value: { flexShrink: 1, fontSize: 14.5, color: colors.text },
    placeholder: { color: colors.muted },
    multiline: { minHeight: 96, textAlignVertical: 'top', paddingTop: 12 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { height: 34, paddingHorizontal: 14, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    chipText: { fontSize: 13, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.onInk },
    pressed: { opacity: 0.7 },
    note: { fontSize: 13, color: colors.muted },
    overlapWarning: { fontSize: 13, color: colors.amberText, backgroundColor: colors.amberSoft, padding: 12, borderRadius: radius.md },
    hint: { fontSize: typeSize.supporting, color: colors.muted, textAlign: 'center', marginTop: -4 },
    error: { color: colors.danger, fontSize: typeSize.supporting },
  });
