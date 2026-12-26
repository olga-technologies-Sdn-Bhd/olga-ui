import { Check } from 'lucide-react-native';
import { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { coreApi } from '../../api/core';
import { nlpApi } from '../../api/nlp';
import { withRetries } from '../../api/client';
import type { VentureIntentSetRequest } from '../../api/types';
import { loadSetup, removeSetup, saveSetup, type SetupMarker } from '../../auth/setupProgress';
import { apiSessionRevision, getApiSessionMemberId } from '../../auth/apiSession';
import { ContactSetup } from './ContactSetup';
import { businessesFrom } from '../../sci/business';
import { saveBusiness } from '../../sci/businessStore';
import { buildIntentSet, cleanTags } from '../../sci/intents';
import { saveIntentSet } from '../../sci/intentStore';
import { expectNewScores } from '../../sci/pendingScores';
import { newId } from '../../sci/ids';
import { IntentTextInput } from '../../components/IntentTextInput';
import { cleanIntentText } from '../../utils/intentText';
import { ChatComposer } from '../../components/ChatComposer';
import { OlgaMark } from '../../components/OlgaMark';
import { Pressable } from '../../components/Pressable';
import { useAuth } from '../../context/AuthContext';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { haptics } from '../../utils/haptics';

// After sign-up, Ol-ga asks about the member's work in the same chat: role,
// company, industry, base, stage, customers and markets. From those it
// drafts who they want to meet, shows the profile to confirm, and saves
// both to the server: the profile to Core, the intent to the matching API.

type Key = 'role' | 'company' | 'industry' | 'based' | 'stage' | 'customers' | 'markets';
type Answers = Partial<Record<Key, string>> & { marketList?: string[] };

type Question = {
  key: Key;
  ask: (a: Answers, first: string) => string;
  chips?: string[];
  multi?: boolean;
  // A chip that asks to type the answer instead.
  typeChip?: string;
  placeholder: string;
  // The field's label, when the placeholder is an example rather than a name.
  label?: string;
  stage: 1 | 2;
};

const QUESTIONS: Question[] = [
  {
    key: 'role',
    ask: (_a, first) => `Thanks, ${first}. Now a little about your work. What's your role?`,
    chips: ['Founder or CEO', 'Director', 'Manager', 'Investor'],
    typeChip: 'Other',
    placeholder: 'Your role',
    stage: 1,
  },
  { key: 'company', ask: () => 'Which company?', placeholder: 'Company name', stage: 1 },
  {
    key: 'industry',
    ask: () => 'Which industry fits best?',
    chips: ['AI and education', 'Workforce', 'SaaS', 'Fintech', 'Telco', 'Government', 'Consulting'],
    typeChip: 'Other',
    placeholder: 'Your industry',
    stage: 1,
  },
  {
    key: 'based',
    ask: () => 'Where are you based?',
    chips: ['Kuala Lumpur', 'Singapore', 'Jakarta'],
    typeChip: 'Somewhere else',
    placeholder: 'City',
    stage: 1,
  },
  {
    key: 'stage',
    ask: (a) => `Two more questions so I can find the right people. What stage is ${a.company || 'your company'} at?`,
    chips: ['Early', 'Scaling', 'Established'],
    placeholder: 'Stage',
    stage: 2,
  },
  {
    key: 'customers',
    ask: () => 'Who are your customers?',
    placeholder: 'e.g. Universities, TVET colleges and government agencies',
    label: 'Your customers',
    stage: 2,
  },
  {
    key: 'markets',
    ask: () => 'Which markets matter most this year? Pick any.',
    chips: ['Malaysia', 'Singapore', 'Indonesia', 'Thailand', 'Vietnam', 'Philippines', 'India'],
    multi: true,
    placeholder: 'Markets',
    stage: 2,
  },
];

type Phase = 'ask' | 'draft' | 'editDraft' | 'confirm' | 'saving';

const listOf = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

// Who they want to meet, written from the answers (edited by the member
// before it is used).
function draftIntent(a: Answers): { text: string; tags: string[] } {
  const markets = a.marketList?.length ? a.marketList : a.based ? [a.based] : [];
  const customers = (a.customers ?? '').trim().replace(/\.$/, '');
  // "SME retailers in Malaysia" + markets Malaysia, Vietnam → "… in Malaysia and
  // Vietnam", never "… in Malaysia in Malaysia and Vietnam".
  const named = (m: string) => new RegExp(`\\b${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(customers);
  const unnamed = markets.filter((m) => !named(m));
  const where = !unnamed.length ? '' : unnamed.length < markets.length ? ` and ${listOf(unnamed)}` : ` in ${listOf(markets)}`;
  const tags = customers
    .split(/,|\band\b|&/i)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 3);
  let text: string;
  if (a.role === 'Investor') {
    text = `Meet founders building in ${a.industry ?? 'my sectors'}${where}, and co-investors who back ${a.stage?.toLowerCase() ?? ''} companies.`.replace('  ', ' ');
    tags.unshift('Founders', 'Co-investors');
  } else {
    const who = customers ? lowerFirst(customers) : 'customers and partners';
    text = `Meet ${who}${where} who could buy from or partner with ${a.company || 'us'}${a.industry ? ` in ${lowerFirst(a.industry)}` : ''}, and investors backing ${a.stage?.toLowerCase() ?? ''} companies like ours.`.replace('  ', ' ');
    tags.push('Investors');
  }
  return { text, tags: [...new Set(tags)].slice(0, 4) };
}

// Lowercases the first word for mid-sentence use, but keeps names and
// acronyms as written (MIT, AI, SaaS).
function lowerFirst(text: string) {
  const word = text.split(/\s+/)[0] ?? '';
  return /[A-Z]/.test(word.slice(1)) ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

type Item = { id: string; from: 'olga' | 'me'; text: string };

export function WorkSetupScreen() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { top, bottom } = useSafeAreaInsets();
  const { name, memberId, needsOnboarding, finishWorkSetup, logOut } = useAuth();
  const first = name?.trim().split(/\s+/)[0] || 'there';

  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [thread, setThread] = useState<Item[]>(() => [{ id: 'q0', from: 'olga', text: QUESTIONS[0].ask({}, first) }]);
  const [typing, setTyping] = useState(false); // the "type it" chip was picked
  const [picked, setPicked] = useState<string[]>([]); // multi-select in progress
  const [phase, setPhase] = useState<Phase>('ask');
  const [draft, setDraft] = useState<{ text: string; tags: string[] }>({ text: '', tags: [] });
  const [draftEdit, setDraftEdit] = useState('');
  const [offer, setOffer] = useState('');
  const [saveError, setSaveError] = useState(false);
  const [offerMissing, setOfferMissing] = useState(false); // Save was tapped too early
  const offerInput = useRef<ComponentRef<typeof TextInput>>(null);
  const summaryY = useRef(0);
  const offerY = useRef(0);
  const ventureAttempt = useRef(newId('venture'));
  const intentAttempt = useRef<{ signature: string; request: VentureIntentSetRequest } | null>(null);
  const [ready, setReady] = useState(false);
  const [contacts, setContacts] = useState(false);
  const [input, setInput] = useState('');
  const [storageError, setStorageError] = useState(false);
  const complete = useRef(false);
  const saving = useRef(false);
  const lastStep = useRef('');
  const progress = useMemo(() => ({
    required: needsOnboarding, index, answers, thread, phase, draft, draftEdit, offer, picked, typing, input,
    venture: ventureAttempt.current, intent: intentAttempt.current,
  }), [needsOnboarding, index, answers, thread, phase, draft, draftEdit, offer, picked, typing, input]);

  useEffect(() => {
    if (!memberId) return;
    let active = true;
    void loadSetup<typeof progress & SetupMarker>(memberId).then(saved => {
      if (!active) return;
      if (needsOnboarding && saved?.contacts) {
        complete.current = true;
        setContacts(true);
      } else if (saved && QUESTIONS[saved.index] && Array.isArray(saved.thread)) {
        setTyping(saved.typing ?? false);
        setInput(saved.input ?? '');
        intentAttempt.current = saved.intent ?? null;
        setIndex(saved.index);
        setAnswers(saved.answers);
        setThread(saved.thread);
        setDraft(saved.draft);
        setDraftEdit(saved.draftEdit);
        setOffer(saved.offer);
        setPicked(saved.picked);
        setPhase(saved.phase === 'saving' ? 'confirm' : saved.phase);
        ventureAttempt.current = saved.venture;
      }
      setReady(true);
    }).catch(() => {
      if (active) setStorageError(true);
    });
    return () => { active = false; };
  }, [memberId, needsOnboarding]);

  useEffect(() => {
    if (!memberId || !ready || complete.current || progress.phase === 'saving') return;
    function persist() {
      if (!memberId || complete.current || saving.current) return;
      void saveSetup(memberId, progress).then(() => setStorageError(false), () => setStorageError(true));
    }
    // Checkpoint answers and selections immediately. Only debounce free typing.
    const step = JSON.stringify([progress.phase, progress.index, progress.picked, progress.typing]);
    const changed = step !== lastStep.current;
    lastStep.current = step;
    if (changed) persist();
    const timer = changed ? undefined : setTimeout(persist, 300);
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') persist();
    });
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      listener.remove();
    };
  }, [memberId, ready, progress]);

  async function leave() {
    if (!memberId || !ready || saving.current) return;
    await saveSetup(memberId, progress).catch(() => setStorageError(true));
    if (needsOnboarding) await logOut();
    else finishWorkSetup(memberId);
  }
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const q = QUESTIONS[index];
  const stage = phase === 'ask' ? q.stage : 3;

  // The previous signup input can still own the keyboard when work setup opens.
  useEffect(() => {
    Keyboard.dismiss();
  }, []);

  function revealLatest() {
    scroller.current?.scrollToEnd({ animated: false });
  }

  useEffect(() => {
    if (phase === 'ask') return;
    const frame = requestAnimationFrame(revealLatest);
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  // A typed answer closes the keyboard while the next question's chips lay out;
  // scroll again once both have settled, or the chips stay below the fold.
  useEffect(() => {
    if (phase !== 'ask') return;
    const timer = setTimeout(revealLatest, 350);
    const hide = Keyboard.addListener('keyboardDidHide', () => setTimeout(revealLatest, 50));
    return () => { clearTimeout(timer); hide.remove(); };
  }, [phase, thread.length]);

  function say(...items: Item[]) {
    setThread((list) => [...list, ...items]);
  }

  function answer(value: string, list?: string[]) {
    const clean = value.trim();
    if (!clean) return;
    haptics.tick();
    const next: Answers = { ...answers, [q.key]: clean, ...(list ? { marketList: list } : {}) };
    setAnswers(next);
    setInput('');
    setTyping(false);
    setPicked([]);
    const me: Item = { id: `a${index}`, from: 'me', text: clean };
    if (index + 1 < QUESTIONS.length) {
      setIndex(index + 1);
      say(me, { id: `q${index + 1}`, from: 'olga', text: QUESTIONS[index + 1].ask(next, first) });
    } else {
      setDraft(draftIntent(next));
      say(me, { id: 'draft', from: 'olga', text: "Here's who I think you want to meet. Edit anything that's not right." });
      setPhase('draft');
    }
  }

  function acceptDraft(text: string) {
    const clean = cleanIntentText(text);
    if (!clean) return;
    setDraft((d) => ({ ...d, text: clean }));
    say({ id: 'ok', from: 'me', text: 'Looks right' }, { id: 'all', from: 'olga', text: 'All set. Please check your profile and confirm.' });
    setPhase('confirm');
  }

  // Save was tapped before the offer is long enough: mark the box and go to it.
  function showOfferProblem() {
    haptics.tick();
    setOfferMissing(true);
    offerInput.current?.focus();
    // After the keyboard has opened and the list has resized.
    setTimeout(() => scroller.current?.scrollTo({ y: Math.max(summaryY.current + offerY.current - 12, 0), animated: true }), 350);
  }

  async function save() {
    const wantText = cleanIntentText(draft.text);
    const offerText = cleanIntentText(offer);
    if (!wantText) {
      setDraftEdit(draft.text);
      setPhase('editDraft');
      return;
    }
    if (saving.current || phase === 'saving') return;
    if (!offerText) {
      showOfferProblem();
      return;
    }
    if (!memberId) return;
    saving.current = true;
    const revision = apiSessionRevision();
    const current = () => revision === apiSessionRevision() && getApiSessionMemberId() === memberId;
    setPhase('saving');
    setSaveError(false);
    const headline = [answers.role, answers.company].filter(Boolean).join(', ').slice(0, 240);
    const summary = [
      `${answers.role ?? ''}${answers.company ? ` at ${answers.company}` : ''}${answers.based ? `, based in ${answers.based}` : ''}.`,
      answers.industry ? `${answers.industry}${answers.stage ? `, ${answers.stage.toLowerCase()} stage` : ''}.` : '',
      answers.customers ? `Customers: ${answers.customers.replace(/\.$/, '')}.` : '',
      answers.marketList?.length ? `Markets: ${listOf(answers.marketList)}.` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 2000);
    try {
      await saveSetup(memberId, progress).catch(() => setStorageError(true));
      if (!current()) return;
      let business = businessesFrom(await coreApi.listVentures())[0];
      if (!business) {
        const industries = await coreApi.getProfileIndustries().catch(() => []);
        if (!current()) return;
        const selectedIndustry = answers.industry?.trim().toLowerCase();
        const industryCode = industries.find(item => item.name.toLowerCase() === selectedIndustry || item.code.toLowerCase() === selectedIndustry)?.code;
        const venture = await coreApi.createVenture({
          venture_id: ventureAttempt.current, name: (answers.company || name || 'My business').slice(0, 250),
          industry_code: industryCode, stage_code: answers.stage?.slice(0, 32).toUpperCase(),
          geography_codes: answers.marketList?.map(market => market.slice(0, 64)),
        }, { idempotencyKey: ventureAttempt.current });
        business = { venture_id: venture.venture_id, name: venture.name };
      }
      if (!current()) return;
      const profile = await coreApi.getMyProfile();
      if (!current()) return;
      await coreApi.updateMyProfile(
        {
          display_name: profile.display_name ?? name ?? '',
          headline: headline || profile.headline,
          professional_summary: summary || profile.professional_summary,
          role_category: profile.role_category ?? answers.role?.slice(0, 64),
          visibility: profile.visibility,
          professional_details: {
            role_title: answers.role?.slice(0, 250), organization: answers.company?.slice(0, 250), industry: answers.industry?.slice(0, 128),
            city: answers.based?.slice(0, 250), stage: answers.stage?.slice(0, 250), customer_segments: answers.customers?.slice(0, 250),
            member_type: answers.role === 'Investor' ? 'Investor' : undefined,
            target_markets: answers.marketList?.map(market => market.slice(0, 120)).slice(0, 20) ?? [],
          },
          offerings: [{
            offering_id: profile.offerings?.[0]?.offering_id ?? ventureAttempt.current,
            venture_id: business.venture_id,
            description: offerText, industry: answers.industry?.slice(0, 128), buyer_industries: answers.customers?.slice(0, 250),
            target_markets: answers.marketList?.map(market => market.slice(0, 120)).slice(0, 20) ?? [],
          }, ...(profile.offerings?.slice(1) ?? [])],
        },
        profile.etag
      );
      await saveBusiness(memberId, business);
      const signature = JSON.stringify([business.venture_id, offerText, wantText, draft.tags]);
      if (intentAttempt.current?.signature !== signature) {
        const tags = cleanTags([answers.industry ?? '', ...draft.tags]);
        const preview = await nlpApi.previewPrimaryIntent({ offer_text: offerText, want_text: wantText, tags });
        intentAttempt.current = { signature, request: buildIntentSet(business.venture_id, offerText, wantText, preview) };
      }
      if (!current()) return;
      // Keep the same intent_set_id if the app closes before the response arrives.
      await saveSetup(memberId, { ...progress, intent: intentAttempt.current }).catch(() => setStorageError(true));
      const request = intentAttempt.current.request;
      const version = await coreApi.getSciSummary().then(s => s.projection_version).catch(() => null);
      await withRetries(timeoutMs => {
        if (!current()) throw new Error('Session changed');
        return nlpApi.submitVentureIntentSet(request, { timeoutMs });
      });
      if (version != null) await expectNewScores(memberId, version);
      await saveIntentSet(memberId, { venture_id: business.venture_id, offer_text: offerText, want_text: wantText, tags: request.tags }).catch(() => undefined);
      if (!current()) return;
      if (needsOnboarding) {
        // Discard the draft. Reopening now only shows the optional contacts step.
        await saveSetup(memberId, { required: true, contacts: true }).catch(() => setStorageError(true));
        complete.current = true;
        setContacts(true);
      } else {
        await removeSetup(memberId).catch(() => undefined);
        complete.current = true;
        finishWorkSetup(memberId);
      }
      haptics.success();
    } catch {
      setSaveError(true);
      setPhase('confirm');
    } finally {
      saving.current = false;
    }
  }

  if (!ready && storageError) {
    return (
      <View style={[styles.page, { justifyContent: 'center', padding: 24, gap: 16 }]}>
        <Text style={styles.error}>Couldn't read your saved progress. Please sign in again.</Text>
        <Pressable track="setup_read_error_exit" onPress={logOut} accessibilityRole="button">
          <Text style={styles.exit}>Sign out</Text>
        </Pressable>
      </View>
    );
  }
  if (!ready || !memberId) return <View style={styles.page} />;
  if (contacts) return <ContactSetup memberId={memberId} onDone={finishWorkSetup} />;

  const chipsFor = phase === 'ask' && !typing && q.chips;
  const activeDraft = phase === 'editDraft' ? draftEdit : draft.text;
  const draftValid = cleanIntentText(activeDraft) !== null;

  return (
    <KeyboardAvoidingView style={styles.page} behavior="padding" enabled={!chipsFor}>
      <View style={[styles.header, { paddingTop: top + 8 }]}>
        <View style={styles.topline}>
          <View style={styles.mark}>
            <OlgaMark size={22} color={colors.onInk} />
          </View>
          <View style={styles.headerText}>
            <Text style={styles.logo}>Ol-ga</Text>
            <Text style={styles.stageText}>Complete your profile</Text>
          </View>
          <Text style={styles.count}>{stage} of 3</Text>
          <Pressable track={needsOnboarding ? 'work_setup_sign_out' : 'work_setup_back'} disabled={phase === 'saving'} onPress={leave} hitSlop={10} accessibilityRole="button">
            <Text style={styles.exit}>{needsOnboarding ? 'Sign out' : 'Back'}</Text>
          </Pressable>
        </View>
        {storageError && <Text style={styles.error}>Couldn't save progress on this phone. Keep the app open.</Text>}
        <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {[1, 2, 3].map((n) => (
            <View key={n} style={[styles.segment, n <= stage && styles.segmentOn]} />
          ))}
        </View>
      </View>

      <ScrollView
        ref={scroller}
        style={styles.flex}
        contentContainerStyle={styles.thread}
        keyboardShouldPersistTaps="handled"
        removeClippedSubviews={false}
        onLayout={phase === 'ask' ? revealLatest : undefined}
        onContentSizeChange={phase === 'ask' ? revealLatest : undefined}
      >
        {thread.map((item) => (
          <Bubble key={item.id} item={item} styles={styles} />
        ))}

        {chipsFor && (
          <View style={styles.chips}>
            {q.chips!.map((c) => {
              const on = picked.includes(c);
              return (
                <Pressable
                  key={c}
                  track="work_setup_chip"
                  onPress={() => (q.multi ? setPicked((l) => (on ? l.filter((x) => x !== c) : [...l, c])) : answer(c))}
                  accessibilityRole={q.multi ? 'checkbox' : 'button'}
                  accessibilityState={q.multi ? { checked: on } : undefined}
                  style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{c}</Text>
                </Pressable>
              );
            })}
            {q.typeChip && (
              <Pressable track="work_setup_other" onPress={() => setTyping(true)} accessibilityRole="button" style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
                <Text style={styles.chipText}>{q.typeChip}</Text>
              </Pressable>
            )}
            {/* Always there (dimmed until a pick), so the first pick never shifts the chips under the finger. */}
            {q.multi && (
              <Pressable track="work_setup_markets_done" disabled={!picked.length} onPress={() => answer(listOf(picked), picked)} accessibilityRole="button" accessibilityState={{ disabled: !picked.length }} style={({ pressed }) => [styles.chip, styles.chipDone, !picked.length && styles.chipDoneOff, pressed && styles.pressed]}>
                <Check size={14} color={colors.onInk} strokeWidth={2.6} />
                <Text style={styles.chipTextOn}>Done</Text>
              </Pressable>
            )}
          </View>
        )}

        {(phase === 'draft' || phase === 'editDraft') && (
          <View style={styles.draft}>
            <Text style={styles.draftLabel}>YOUR INTENT · DRAFT</Text>
            <IntentTextInput
              key={phase}
              kind="want"
              value={activeDraft}
              onChangeText={setDraftEdit}
              editable={phase === 'editDraft'}
              autoFocus={phase === 'editDraft'}
            />
            {phase === 'draft' && draft.tags.length > 0 && (
              <View style={styles.tags}>
                {draft.tags.map((t) => (
                  <View key={t} style={styles.tag}>
                    <Text style={styles.tagText}>{t}</Text>
                  </View>
                ))}
              </View>
            )}
            <View style={styles.draftActions}>
              {phase === 'draft' ? (
                <Pressable track="work_setup_edit" onPress={() => { setDraftEdit(draft.text); setPhase('editDraft'); }} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.btnOutline, pressed && styles.pressed]}>
                  <Text style={styles.btnOutlineText}>Edit</Text>
                </Pressable>
              ) : (
                <Pressable track="work_setup_edit_cancel" onPress={() => setPhase('draft')} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.btnOutline, pressed && styles.pressed]}>
                  <Text style={styles.btnOutlineText}>Cancel</Text>
                </Pressable>
              )}
              <Pressable
                track="work_setup_looks_right"
                onPress={() => acceptDraft(activeDraft)}
                disabled={!draftValid}
                accessibilityRole="button"
                accessibilityState={{ disabled: !draftValid }}
                style={({ pressed }) => [styles.btn, styles.btnInk, (pressed || !draftValid) && styles.pressed]}
              >
                <Text style={styles.btnInkText}>{phase === 'editDraft' ? 'Save' : 'Looks right'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {(phase === 'confirm' || phase === 'saving') && (
          <View style={styles.summary} onLayout={(e) => { summaryY.current = e.nativeEvent.layout.y; }}>
            <View style={styles.summaryHead}>
              <View style={styles.initials}>
                <Text style={styles.initialsText}>{(name ?? '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}</Text>
              </View>
              <View style={styles.flex}>
                <Text style={styles.summaryName}>{name}</Text>
                <Text style={styles.summarySub}>Review your details</Text>
              </View>
            </View>
            <Row label="Role" value={[answers.role, answers.company].filter(Boolean).join(', ')} styles={styles} />
            <Row label="Industry" value={[answers.industry, answers.stage].filter(Boolean).join(' · ')} styles={styles} />
            <Row label="Based in" value={answers.based} styles={styles} />
            <Row label="Markets" value={answers.marketList?.join(', ')} styles={styles} />
            <View onLayout={(e) => { offerY.current = e.nativeEvent.layout.y; }}>
              <IntentTextInput
                kind="offer"
                value={offer}
                onChangeText={setOffer}
                editable={phase !== 'saving'}
                inputRef={offerInput}
                requiredError={offerMissing ? 'Add what you offer (at least 50 characters).' : undefined}
              />
            </View>
            <Row label="Who you want to meet" value={draft.text} styles={styles} />
            <Text style={styles.never}>Ol-ga never reads your messages. You can change all of this later in Account.</Text>
            {saveError && <Text style={styles.error}>Couldn't save your profile. Check your connection and try again.</Text>}
            <Pressable
              track="work_setup_save"
              onPress={save}
              disabled={phase === 'saving'}
              accessibilityRole="button"
              style={({ pressed }) => [styles.btn, styles.btnInk, styles.btnWide, (pressed || phase === 'saving') && styles.pressed]}
            >
              <Text style={styles.btnInkText}>{phase === 'saving' ? 'Saving…' : 'Save profile'}</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      {/* Typing: free answers, or "Other" for a chip question. */}
      {phase === 'ask' && (!q.chips || typing) && (
        <View style={[styles.composer, { paddingBottom: Math.max(bottom, 10) }]}>
          <ChatComposer key={`${q.key}-${typing}`} value={input} onChangeText={setInput} placeholder={q.placeholder} inputLabel={q.label ?? q.placeholder} submitLabel="Send" onSubmit={(v) => answer(v)} />
          {typing && (
            <Text style={styles.back} onPress={() => { setInput(''); setTyping(false); }} suppressHighlighting accessibilityRole="button">
              Pick from the list instead
            </Text>
          )}
        </View>
      )}
      {!(phase === 'ask' && (!q.chips || typing)) && <View style={{ height: Math.max(bottom, 10) }} />}
    </KeyboardAvoidingView>
  );
}

function Bubble({ item, styles }: { item: Item; styles: ReturnType<typeof makeStyles> }) {
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(rise, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [rise]);
  const mine = item.from === 'me';
  return (
    <Animated.View
      style={[
        styles.bubble,
        mine ? styles.mine : styles.theirs,
        { opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] },
      ]}
    >
      <Text style={mine ? styles.mineText : styles.theirsText}>{item.text}</Text>
    </Animated.View>
  );
}

function Row({ label, value, styles }: { label: string; value?: string; styles: ReturnType<typeof makeStyles> }) {
  if (!value) return null;
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    header: { paddingHorizontal: 16, paddingBottom: 10, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    topline: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    mark: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
    headerText: { flex: 1 },
    logo: { fontFamily: fonts.headingExtraBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    stageText: { fontSize: 11.5, color: colors.muted },
    count: { fontSize: 12, color: colors.muted },
    exit: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.text, marginLeft: 6 },
    progress: { flexDirection: 'row', gap: 4 },
    segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.progressTrack },
    segmentOn: { backgroundColor: colors.accent },

    thread: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 8 },
    bubble: { maxWidth: '86%', paddingHorizontal: 13, paddingVertical: 9, borderRadius: 16 },
    theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface2, borderTopLeftRadius: 4 },
    mine: { alignSelf: 'flex-end', backgroundColor: colors.ink, borderTopRightRadius: 4 },
    theirsText: { fontSize: 14, lineHeight: 20, color: colors.text },
    mineText: { fontSize: 14, lineHeight: 20, color: colors.onInk },

    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 34, paddingHorizontal: 13, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, backgroundColor: colors.bg },
    chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    chipDone: { backgroundColor: colors.ink, borderColor: colors.ink },
    chipDoneOff: { opacity: 0.35 },
    chipText: { fontSize: 13, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.onInk },
    pressed: { opacity: 0.7 },

    draft: { borderWidth: 1, borderColor: colors.accent, borderRadius: 16, padding: 14, gap: 8, marginTop: 2 },
    draftLabel: { fontFamily: fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.8, fontWeight: semibold, color: colors.accent },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    tag: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, backgroundColor: colors.accentFill },
    tagText: { fontSize: 12, color: colors.text },
    draftActions: { flexDirection: 'row', gap: 8, marginTop: 4 },

    btn: { flex: 1, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
    btnWide: { flex: 0, alignSelf: 'stretch', marginTop: 6 },
    btnInk: { backgroundColor: colors.ink },
    btnInkText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.onInk },
    btnOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline },
    btnOutlineText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },

    summary: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, borderRadius: 16, padding: 14, gap: 8, marginTop: 2 },
    summaryHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 },
    initials: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
    initialsText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    summaryName: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    summarySub: { fontSize: 12, color: colors.positive },
    row: { flexDirection: 'row', gap: 12, paddingVertical: 2 },
    rowLabel: { width: 72, fontSize: 12.5, color: colors.muted },
    rowValue: { flex: 1, fontSize: 12.5, lineHeight: 17, color: colors.text, textAlign: 'right' },
    never: { fontSize: 11.5, lineHeight: 16, color: colors.muted, marginTop: 4 },
    error: { fontSize: 12, color: colors.danger },

    composer: { paddingHorizontal: 16, paddingTop: 6, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    back: { fontSize: 12.5, color: colors.muted, textAlign: 'center', paddingVertical: 2 },

  });
