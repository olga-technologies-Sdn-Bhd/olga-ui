import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutAnimation, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { coreApi } from '../../api/core';
import type { SciContact, SciSummary } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { SciPeopleList, SciPersonSheet } from '../../components/sci/SciPerson';
import { HomeStackParamList } from '../../navigation/types';
import { sciColors } from '../../sci/palette';
import { connectionProblem, GENERIC_PROBLEM, safeLogLine } from '../../sci/problems';
import { appendPage, countOrNull, displayScore, formatCount, isHistory, sameSciSnapshot } from '../../sci/score';
import type { BandKey } from '../../sci/visual';
import { useQuickInvite } from '../../sci/useQuickInvite';
import { useReduceMotion } from '../../components/sci/useReduceMotion';
import { haptics } from '../../utils/haptics';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'SciPeople'>;

type Sort = 'fit' | 'name';

const FILTERS: { key: BandKey | null; label: string }[] = [
  { key: null, label: 'All' },
  { key: 'NETWORK', label: 'High match' },
  { key: 'WAITLIST', label: 'Highly matched' },
  { key: 'REPOSITORY', label: 'Repository' },
];

// Everyone in the member's SCI, on its own page: filter by band, search by
// name, sort by fit or name, and load more as the server pages. History
// (removed or frozen people) sits at the end.
export function SciPeopleScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const palette = useMemo(() => sciColors(colors), [colors]);
  const bandColor: Record<BandKey, string> = { NETWORK: palette.network, WAITLIST: palette.waitlist, REPOSITORY: palette.repository };
  const [band, setBandRaw] = useState<BandKey | null>(route.params?.band ?? null);
  const currentBand = useRef(band);
  currentBand.current = band;
  useEffect(() => setBandRaw(route.params?.band ?? null), [route.params]);
  const reduceMotion = useReduceMotion();
  // Rows slide and fade into their new places when the filter or sort changes.
  const smooth = () => {
    if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
  };
  const setBand = (b: BandKey | null) => {
    if (b !== band) haptics.tick();
    smooth();
    setBandRaw(b);
  };
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('fit');
  const [items, setItems] = useState<SciContact[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [person, setPerson] = useState<SciContact | null>(null);
  const [summary, setSummary] = useState<SciSummary | null>(null);
  const { inviteState, invite: quickInvite } = useQuickInvite(route.params?.ventureId);
  const itemsRef = useRef<SciContact[]>([]);
  const generation = useRef(0);

  const show = (next: SciContact[]) => {
    itemsRef.current = next;
    setItems(next);
  };
  const report = (what: string, e: unknown) => {
    const line = safeLogLine(what, e);
    if (line) console.warn(line);
  };

  const load = useCallback(async () => {
    const id = ++generation.current;
    const current = () => generation.current === id && currentBand.current === band;
    show([]);
    setPerson(null);
    setSummary(null);
    setCursor(null);
    setProblem(null);
    setLooked(false);
    setLoadingMore(false);
    try {
      let before = await coreApi.getSciSummary();
      for (let attempt = 0; attempt < 2 && current(); attempt++) {
        const page = await coreApi.getSciContacts({ band: band ?? undefined });
        const after = await coreApi.getSciSummary();
        if (!current()) return;
        if (sameSciSnapshot(before, after)) {
          show(page.items);
          setSummary(after);
          setCursor(page.next_cursor ?? null);
          return;
        }
        before = after;
      }
      if (current()) throw new Error('SCI changed during refresh');
    } catch (e) {
      if (!current()) return;
      report('Load SCI people', e);
      setProblem(connectionProblem(e) ?? GENERIC_PROBLEM);
    } finally {
      if (current()) setLooked(true);
    }
  }, [band]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => { generation.current++; };
  }, [load]));

  const more = async () => {
    if (!cursor || loadingMore || !summary) return;
    const id = ++generation.current;
    const current = () => generation.current === id && currentBand.current === band;
    setLoadingMore(true);
    try {
      const page = await coreApi.getSciContacts({ cursor, band: band ?? undefined });
      const after = await coreApi.getSciSummary();
      if (!current()) return;
      if (!sameSciSnapshot(summary, after)) return await load();
      if (page.next_cursor === cursor) throw new Error('Repeated SCI cursor');
      show(appendPage(itemsRef.current, page.items));
      setCursor(page.next_cursor ?? null);
      setProblem(null);
    } catch (e) {
      if (!current()) return;
      report('Load more SCI people', e);
      setProblem(connectionProblem(e) ?? GENERIC_PROBLEM);
    } finally {
      if (current()) setLoadingMore(false);
    }
  };

  const active = items.filter((c) => !isHistory(c));
  const history = items.filter(isHistory);
  const counts = useMemo(() => {
    const n: Record<string, number | null> = { ALL: active.length, NETWORK: 0, WAITLIST: 0, REPOSITORY: 0 };
    active.forEach((c) => {
      if (typeof n[c.band] === 'number') n[c.band] = (n[c.band] as number) + 1;
    });
    if (summary) {
      const sci = countOrNull(summary.sci_count);
      const pot = countOrNull(summary.potential_count);
      n.NETWORK = sci === null && pot === null ? n.NETWORK : (sci ?? 0) + (pot ?? 0);
      n.WAITLIST = countOrNull(summary.waitlist_count) ?? n.WAITLIST;
      n.REPOSITORY = countOrNull(summary.repository_count) ?? n.REPOSITORY;
      n.ALL = countOrNull(summary.total_contact_count) ?? n.ALL;
    }
    return n;
  }, [active, summary]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = active.filter((c) => (!band || c.band === band) && (!q || c.label.toLowerCase().includes(q)));
    return sort === 'name'
      ? [...list].sort((a, b) => a.label.localeCompare(b.label))
      : [...list].sort((a, b) => (displayScore(b.score) ?? -1) - (displayScore(a.score) ?? -1));
  }, [active, band, q, sort]);

  const invite = () => {
    setPerson(null);
    navigation.navigate('ConnectContacts', { ventureId: route.params?.ventureId });
  };

  return (
    <Screen onRefresh={load}>
      <BackHeader onBack={() => navigation.goBack()} title={band === 'WAITLIST' ? 'Highly matched' : 'People'} />

      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search by name"
        placeholderTextColor={colors.muted}
        style={styles.input}
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel="Search by name"
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.filters}>
        {FILTERS.map((f) => {
          const on = band === f.key;
          const n = counts[f.key ?? 'ALL'];
          return (
            <Pressable track="sci_people_band"
              key={f.label}
              onPress={() => setBand(f.key)}
              style={[styles.filter, on && styles.filterOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${f.label}, ${n === null ? 'count unavailable' : `${n} ${n === 1 ? 'person' : 'people'}`}`}
            >
              {f.key && <View style={[styles.dot, { backgroundColor: bandColor[f.key] }]} />}
              <Text style={[styles.filterText, on && styles.filterTextOn]}>{f.label}</Text>
              <Text style={[styles.filterCount, on && styles.filterTextOn]}>{n === null ? '–' : formatCount(n)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.listHead}>
        <Text style={styles.count}>
          {formatCount(shown.length)} {shown.length === 1 ? 'person' : 'people'}
        </Text>
        <Pressable track="sci_people_sort"
          onPress={() => {
            smooth();
            setSort(sort === 'fit' ? 'name' : 'fit');
          }}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Sorted by ${sort === 'fit' ? 'best fit' : 'name'}. Change sort`}
        >
          <Text style={styles.sort}>{sort === 'fit' ? 'Best fit first' : 'A to Z'} ⇅</Text>
        </Pressable>
      </View>

      <Card>
        {!looked ? (
          <View accessible accessibilityLabel="Loading your people">
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={styles.skelRow}>
                <View style={styles.skelAvatar} />
                <View style={styles.skelText}>
                  <View style={[styles.skelLine, { width: `${60 - i * 8}%` }]} />
                  <View style={[styles.skelLine, styles.skelShort]} />
                </View>
                <View style={styles.skelDial} />
              </View>
            ))}
          </View>
        ) : problem && items.length === 0 ? (
          <>
            <Text style={styles.body}>{problem}</Text>
            <Button track="try_again" label="Try again" variant="secondary" small onPress={load} style={styles.action} />
          </>
        ) : shown.length === 0 ? (
          <Text style={styles.body}>{q ? `No one called "${query.trim()}".` : items.length === 0 ? 'No one here yet.' : 'No one in this band yet.'}</Text>
        ) : (
          <SciPeopleList people={shown} onPress={setPerson} />
        )}
      </Card>

      {cursor && <Button track="load_more" label="Load more" variant="secondary" loading={loadingMore} onPress={more} />}
      {problem && items.length > 0 && <Text style={styles.sub}>{problem}</Text>}

      {history.length > 0 && !q && (
        <>
          <Text style={styles.section}>History</Text>
          <Card>
            <SciPeopleList people={history} muted onPress={setPerson} />
          </Card>
        </>
      )}

      <Button track="invite_more_people" label="Connect contacts" variant="secondary" onPress={invite} />

      <SciPersonSheet
        person={person}
        onClose={() => setPerson(null)}
        onInvite={async () => {
          if (!person) return;
          await quickInvite(person.link_id);
          load();
        }}
        inviteState={person ? inviteState[person.link_id] : undefined}
      />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radius.md,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: colors.text,
      fontSize: 15,
    },
    bleed: { marginHorizontal: -20 },
    filters: { gap: 8, paddingHorizontal: 20 },
    filter: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, minHeight: touchTarget, borderRadius: 18, backgroundColor: colors.surface2, borderWidth: 1, borderColor: 'transparent' },
    filterOn: { backgroundColor: colors.surface, borderColor: colors.text },
    dot: { width: 7, height: 7, borderRadius: 4 },
    filterText: { fontSize: 13, color: colors.muted },
    filterCount: { fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] },
    filterTextOn: { color: colors.text, fontWeight: semibold },
    listHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
    count: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.muted },
    sort: { fontSize: 13, fontWeight: semibold, color: colors.accent },
    section: { fontSize: 12, fontWeight: semibold, color: colors.muted, textTransform: 'uppercase', letterSpacing: 1, marginTop: 8 },
    sub: { fontSize: typeSize.caption, color: colors.muted },
    body: { fontSize: 13, lineHeight: 19, color: colors.text },
    action: { marginTop: 10, alignSelf: 'flex-start' },
    skelRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    skelText: { flex: 1, gap: 2 },
    skelAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface2 },
    skelLine: { height: 10, borderRadius: 5, backgroundColor: colors.surface2, marginVertical: 3 },
    skelShort: { width: '34%' },
    skelDial: { width: 40, height: 40, borderRadius: 20, borderWidth: 4, borderColor: colors.surface2 },
  });
