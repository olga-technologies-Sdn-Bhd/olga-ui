import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircleAlert } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, getMemberId, withRetries } from '../../api/client';
import { useNearby } from '../../context/NearbyContext';
import { useLive } from '../../context/LiveContext';
import { navigationRef } from '../../navigation/navigationRef';
import { coreApi } from '../../api/core';
import { nlpApi } from '../../api/nlp';
import type { PrimaryIntentPreview, VentureIntentSetRequest } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { IntentTextInput } from '../../components/IntentTextInput';
import { showDialog } from '../../components/DialogHost';
import { RemovableTag } from '../../components/RemovableTag';
import { Screen } from '../../components/Screen';
import { TagInput } from '../../components/TagInput';
import { useAuth } from '../../context/AuthContext';
import { HomeStackParamList } from '../../navigation/types';
import { loadIntentSet, saveIntentSet, removeIntentSet } from '../../sci/intentStore';
import {
  buildIntentSet,
  cleanIntentText,
  cleanTags,
  intentProblem,
  MAX_TAGS,
  previewProblem,
  SavedIntentSet,
} from '../../sci/intents';
import { expectNewScores } from '../../sci/pendingScores';
import { safeLogLine } from '../../sci/problems';
import { countOrNull } from '../../sci/score';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'OfferWant'>;

// What the business offers and wants, with tags. The member previews it, then
// saves it exactly as previewed. Saving starts a recalculation of their scores,
// which the network screen follows.
export function OfferWantScreen({ navigation, route }: Props) {
  const { ventureId } = route.params;
  const { applyGoals, isLive, generalUntil } = useLive();
  const { available: nearby } = useNearby();
  const [version, setVersion] = useState<string>();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { memberId } = useAuth();
  const [loading, setLoading] = useState(true);
  const [offer, setOffer] = useState('');
  const [want, setWant] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [saved, setSaved] = useState<SavedIntentSet | null>(null);
  const [preview, setPreview] = useState<PrimaryIntentPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  // The same preview saved again after a lost answer is the same request (same
  // IDs and key); anything else is a new one.
  const attempt = useRef<{ signature: string; request: VentureIntentSetRequest; versionBefore: number | null } | null>(null);

  useEffect(() => {
    let active = true;
    if (!memberId) {
      setLoading(false);
      return;
    }
    coreApi.primaryIntent().then(goals => {
      if (goals.venture_id === ventureId && goals.status === 'READY' && goals.offer_text && goals.want_text) {
        if (active) setVersion(goals.e_tag);
        return { venture_id: ventureId, offer_text: goals.offer_text, want_text: goals.want_text, tags: goals.tags ?? [] };
      }
      if (goals.status === 'MISSING') return null;
      return loadIntentSet(memberId, ventureId);
    }).catch(() => loadIntentSet(memberId, ventureId))
      .then((s) => {
        if (!active || !s) return;
        setSaved(s);
        setOffer(s.offer_text);
        setWant(s.want_text);
        setTags(s.tags);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [memberId, ventureId]);

  const cleanOffer = cleanIntentText(offer);
  const cleanWant = cleanIntentText(want);
  const ready = !!cleanOffer && !!cleanWant && tags.length > 0;

  // Any change to the words or tags makes the preview out of date.
  const changeOffer = (v: string) => (setOffer(v), setPreview(null), setJustSaved(false));
  const changeWant = (v: string) => (setWant(v), setPreview(null), setJustSaved(false));
  const changeTags = (v: string[]) => (setTags(cleanTags(v)), setPreview(null), setJustSaved(false));

  const runPreview = async () => {
    if (!ready || busy) return;
    setBusy('preview');
    try {
      setPreview(await nlpApi.previewPrimaryIntent({ offer_text: cleanOffer!, want_text: cleanWant!, tags }));
    } catch (e) {
      const line = safeLogLine('Preview primary intent', e);
      if (line) console.warn(line);
      showDialog("Couldn't preview your details", previewProblem(e), undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!preview || !cleanOffer || !cleanWant || !memberId || busy) return;
    const signature = `${cleanOffer}|${cleanWant}|${preview.tag_fingerprint}|${preview.previewed_at}`;
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, request: buildIntentSet(ventureId, cleanOffer, cleanWant, preview), versionBefore: null };
    }
    const current = attempt.current;
    const request = current.request;
    setBusy('save');
    // The score version on show before this save, to know when new ones are in.
    current.versionBefore ??= await coreApi
      .getSciSummary()
      .then((s) => countOrNull(s.projection_version))
      .catch(() => null);
    try {
      await withRetries((timeoutMs) => nlpApi.submitVentureIntentSet(request, { timeoutMs }));
      if (current.versionBefore !== null) await expectNewScores(memberId, current.versionBefore);
      const next: SavedIntentSet = { venture_id: ventureId, offer_text: cleanOffer, want_text: cleanWant, tags: preview.canonical_tags };
      await saveIntentSet(memberId, next).catch(() => undefined);
      attempt.current = null;
      setSaved(next);
      setTags(preview.canonical_tags);
      setPreview(null);
      setJustSaved(true);
      if (getMemberId() === memberId) applyGoals(cleanOffer, cleanWant);
      if (route.params.resumeLive && memberId === getMemberId() && navigation.isFocused()) {
        const resumeLive = route.params.resumeLive;
        navigation.setParams({ resumeLive: undefined });
        navigationRef.navigate('GoLiveTab', { screen: 'GoLive', params: { resumeLive } });
      }
    } catch (e) {
      // The server refused this exact request for good (e.g. tags changed too
      // recently): the next try is a new one.
      if (e instanceof ApiError && e.status === 409) attempt.current = null;
      const line = safeLogLine('Save primary intent', e);
      if (line) console.warn(`${line}, intent_set_id=${request.intent_set_id}`);
      showDialog("Couldn't save your details", intentProblem(e), undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const remove = () => {
    if (!memberId || !version || busy) return;
    if (isLive || generalUntil || nearby) return showDialog('Stop Go Live first', 'End your live session before removing your goals.');
    showDialog('Remove your permanent goals?', 'This removes your current Offer and Want and clears your current SCI score. You keep your connections. You’ll need new goals to go live.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        if (getMemberId() !== memberId) return;
        setBusy('save');
        try {
          await coreApi.removePrimaryIntent(version);
          await removeIntentSet(memberId).catch(() => undefined);
          if (getMemberId() !== memberId) return;
          applyGoals('', '');
          setSaved(null);
          setOffer('');
          setWant('');
          setTags([]);
          setVersion(undefined);
        } catch { showDialog('Could not remove goals', 'Stop any live session, reopen your goals and try again.'); }
        finally { setBusy(null); }
      } },
    ]);
  };

  const seeNetwork = () => navigation.navigate('Sci', { ventureId });

  return (
    <Screen>
      <BackHeader onBack={() => navigation.goBack()} title="Your goals" />
      {loading ? (
        <Text style={styles.sub}>Loading…</Text>
      ) : (
        <>
          <Text style={styles.lead}>These are your permanent goals. Saving updates your SCI. You can change who you’re looking for just for a Go Live session.</Text>
          <Text style={styles.label}>What you offer</Text>
          <IntentTextInput kind="offer" value={offer} onChangeText={changeOffer} editable={!busy} />
          <Text style={styles.label}>What you’re looking for</Text>
          <IntentTextInput kind="want" value={want} onChangeText={changeWant} editable={!busy} />
          <Text style={styles.label}>Tags</Text>
          <View style={styles.tags}>
            {tags.map((t) => (
              <RemovableTag key={t} label={t} onRemove={() => changeTags(tags.filter((x) => x !== t))} />
            ))}
          </View>
          {tags.length < MAX_TAGS && <TagInput placeholder="e.g. Manufacturing" onAdd={(t) => changeTags([...tags, t])} />}
          <Text style={styles.note}>Add at least one tag. You can change your tags once every 24 hours. You can edit the wording without changing the tags.</Text>

          {!preview && <Button track="preview_details" label="Preview details" loading={busy === 'preview'} disabled={!ready} onPress={runPreview} style={styles.action} />}

          {preview && (
            <>
              <Card>
                <Text style={styles.title}>Draft for review</Text>
                <Text style={styles.body}>{preview.preview_text}</Text>
              </Card>
              <Button track="save_changes" label={route.params.resumeLive ? 'Save and continue to Go Live' : 'Save changes'} loading={busy === 'save'} onPress={save} />
              <Button track="edit" label="Edit" variant="secondary" onPress={() => setPreview(null)} />
            </>
          )}

          {justSaved && !preview && (
            <Card>
              <Text style={styles.title}>Saved</Text>
              <Text style={styles.body}>Ol-ga is updating your scores. Your current numbers stay on screen until they are ready.</Text>
              <Button track="see_your_network" label="See your SCI™" small onPress={seeNetwork} style={styles.action} />
            </Card>
          )}
          {version && !justSaved && !preview && <Button track="remove_goals" label="Remove saved goals" variant="secondary" disabled={!!busy} onPress={remove} />}
          {saved && !justSaved && !preview && <Button track="see_your_network" label="See your SCI™" variant="secondary" onPress={seeNetwork} />}
        </>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    lead: { fontSize: typeSize.body, lineHeight: 24, color: colors.text },
    label: {
      fontFamily: fonts.monoBold,
      fontSize: 11,
      letterSpacing: 1.5,
      textTransform: 'uppercase',
      color: colors.muted,
      fontWeight: semibold,
      marginTop: 6,
    },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    note: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.muted },
    gap: { marginTop: 8 },
    action: { marginTop: 8, alignSelf: 'flex-start' },
    sub: { fontSize: 12, color: colors.muted },
    title: { fontSize: 16, fontWeight: semibold, color: colors.text, marginBottom: 6 },
    body: { fontSize: typeSize.supporting, lineHeight: 21, color: colors.text },
  });
