import { Check } from 'lucide-react-native';
import { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { coreApi } from '../../api/core';
import { nlpApi } from '../../api/nlp';
import { newIdempotencyKey, withRetries } from '../../api/client';
import type { VentureIntentSetRequest } from '../../api/types';
import { buildContactImport, deviceContactsFrom, DIAL_CODES, IMPORT_MAX } from '../../sci/contacts';
import { askForContactsAccess, readDeviceContacts } from '../../sci/deviceContacts';
import { setPhoneContacts } from '../../sci/connectedContacts';
import { rememberPhone } from '../../sci/contactSources';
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
// Steps 1 and 2 of 5 (account and verification) were the sign-up itself.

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
  stage: 3 | 4;
};

const QUESTIONS: Question[] = [
  {
    key: 'role',
    ask: (_a, first) => `Thanks, ${first}. Now a little about your work. What's your role?`,
    chips: ['Founder or CEO', 'Director', 'Manager', 'Investor'],
    typeChip: 'Other',
    placeholder: 'Your role',
    stage: 3,
  },
  { key: 'company', ask: () => 'Which company?', placeholder: 'Company name', stage: 3 },
  {
    key: 'industry',
    ask: () => 'Which industry fits best?',
    chips: ['AI and education', 'Workforce', 'SaaS', 'Fintech', 'Telco', 'Government', 'Consulting'],
    typeChip: 'Other',
    placeholder: 'Your industry',
    stage: 3,
  },
  {
    key: 'based',
    ask: () => 'Where are you based?',
    chips: ['Kuala Lumpur', 'Singapore', 'Jakarta'],
    typeChip: 'Somewhere else',
    placeholder: 'City',
    stage: 3,
  },
  {
    key: 'stage',
    ask: (a) => `Two more questions so I can find the right people. What stage is ${a.company || 'your company'} at?`,
    chips: ['Early', 'Scaling', 'Established'],
    placeholder: 'Stage',
    stage: 4,
  },
  {
    key: 'customers',
    ask: () => 'Who are your customers?',
    placeholder: 'e.g. Universities, TVET colleges and government agencies',
    stage: 4,
  },
  {
    key: 'markets',
    ask: () => 'Which markets matter most this year? Pick any.',
    chips: ['Malaysia', 'Singapore', 'Indonesia', 'Thailand', 'Vietnam', 'Philippines', 'India'],
    multi: true,
    placeholder: 'Markets',
    stage: 4,
  },
];

type Phase = 'ask' | 'draft' | 'editDraft' | 'confirm' | 'saving' | 'welcome';

const listOf = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

// Who they want to meet, written from the answers (edited by the member
// before it is used).
function draftIntent(a: Answers): { text: string; tags: string[] } {
  const markets = a.marketList?.length ? a.marketList : a.based ? [a.based] : [];
  const where = markets.length ? ` in ${listOf(markets)}` : '';
  const customers = (a.customers ?? '').trim().replace(/\.$/, '');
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
  const { name, memberId, mobile, finishWorkSetup } = useAuth();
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
  const [contactsSkipped, setContactsSkipped] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [offerMissing, setOfferMissing] = useState(false); // Save was tapped too early
  const offerInput = useRef<ComponentRef<typeof TextInput>>(null);
  const summaryY = useRef(0);
  const offerY = useRef(0);
  const ventureAttempt = useRef(newId('venture'));
  const intentAttempt = useRef<{ signature: string; request: VentureIntentSetRequest } | null>(null);
  const importedPhone = useRef(false);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const q = QUESTIONS[index];
  const stage = phase === 'ask' ? q.stage : 5;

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

  function say(...items: Item[]) {
    setThread((list) => [...list, ...items]);
  }

  function answer(value: string, list?: string[]) {
    const clean = value.trim();
    if (!clean) return;
    haptics.tick();
    const next: Answers = { ...answers, [q.key]: clean, ...(list ? { marketList: list } : {}) };
    setAnswers(next);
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

  async function save(importPhone: boolean) {
    const wantText = cleanIntentText(draft.text);
    const offerText = cleanIntentText(offer);
    if (!wantText) {
      setDraftEdit(draft.text);
      setPhase('editDraft');
      return;
    }
    if (phase === 'saving') return;
    if (!offerText) {
      showOfferProblem();
      return;
    }
    if (!memberId) return;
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
      let business = businessesFrom(await coreApi.listVentures())[0];
      if (!business) {
        const industries = await coreApi.getProfileIndustries().catch(() => []);
        const selectedIndustry = answers.industry?.trim().toLowerCase();
        const industryCode = industries.find(item => item.name.toLowerCase() === selectedIndustry || item.code.toLowerCase() === selectedIndustry)?.code;
        const venture = await coreApi.createVenture({
          venture_id: ventureAttempt.current, name: (answers.company || name || 'My business').slice(0, 250),
          industry_code: industryCode, stage_code: answers.stage?.slice(0, 32).toUpperCase(),
          geography_codes: answers.marketList?.map(market => market.slice(0, 64)),
        }, { idempotencyKey: ventureAttempt.current });
        business = { venture_id: venture.venture_id, name: venture.name };
      }
      const profile = await coreApi.getMyProfile();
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
      // Import before submitting the primary intents so the initial scoring job includes these contacts.
      if (importPhone && !importedPhone.current) {
        if (await askForContactsAccess()) {
          const raw = await readDeviceContacts();
          const code = DIAL_CODES.find(d => mobile?.startsWith(d.code))?.code;
          const people = deviceContactsFrom(raw, code);
          const seen = new Set<string>();
          const unique = people.filter(p => {
            const keys = [p.email?.toLowerCase(), p.phone].filter((v): v is string => !!v);
            const duplicate = keys.some(k => seen.has(k));
            keys.forEach(k => seen.add(k));
            return !duplicate;
          });
          for (let i = 0; i < unique.length; i += IMPORT_MAX) {
            const request = buildContactImport(unique.slice(i, i + IMPORT_MAX), memberId);
            const key = newIdempotencyKey();
            await withRetries(timeoutMs => coreApi.importContacts(request, { idempotencyKey: key, timeoutMs }));
          }
          setPhoneContacts(raw);
          await rememberPhone(memberId);
          importedPhone.current = true;
        } else setContactsSkipped(true);
      }

      await saveBusiness(memberId, business);
      const signature = JSON.stringify([business.venture_id, offerText, wantText, draft.tags]);
      if (intentAttempt.current?.signature !== signature) {
        const tags = cleanTags([answers.industry ?? '', ...draft.tags]);
        const preview = await nlpApi.previewPrimaryIntent({ offer_text: offerText, want_text: wantText, tags });
        intentAttempt.current = { signature, request: buildIntentSet(business.venture_id, offerText, wantText, preview) };
      }
      const request = intentAttempt.current.request;
      const version = await coreApi.getSciSummary().then(s => s.projection_version).catch(() => null);
      await withRetries(timeoutMs => nlpApi.submitVentureIntentSet(request, { timeoutMs }));
      if (version != null) await expectNewScores(memberId, version);
      await saveIntentSet(memberId, { venture_id: business.venture_id, offer_text: offerText, want_text: wantText, tags: request.tags }).catch(() => undefined);
      haptics.success();
      setPhase('welcome');
    } catch {
      setSaveError(true);
      setPhase('confirm');
    }
  }

  if (phase === 'welcome') return <Welcome first={first} onDone={finishWorkSetup} styles={styles} colors={colors} />;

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
            <Text style={styles.stageText}>Setting up your account · about 3 min</Text>
          </View>
          <Text style={styles.count}>{stage} of 5</Text>
          <Pressable track="work_setup_skip" onPress={finishWorkSetup} hitSlop={10} accessibilityRole="button">
            <Text style={styles.skip}>Skip</Text>
          </Pressable>
        </View>
        <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {[1, 2, 3, 4, 5].map((n) => (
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
            {q.multi && picked.length > 0 && (
              <Pressable track="work_setup_markets_done" onPress={() => answer(listOf(picked), picked)} accessibilityRole="button" style={({ pressed }) => [styles.chip, styles.chipDone, pressed && styles.pressed]}>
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
                <Text style={styles.summarySub}>Email and mobile verified</Text>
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
            <Text style={styles.never}>Import your phone contacts into SCI™ to score them against your goals. No invitations are sent.</Text>
            {contactsSkipped && <Text style={styles.never}>Contacts permission was declined. You can import contacts later.</Text>}
            <Text style={styles.never}>Ol-ga never reads your messages. You can change all of this later in Account.</Text>
            {saveError && <Text style={styles.error}>Couldn't save your profile. Check your connection and try again.</Text>}
            <Pressable
              track="work_setup_save"
              onPress={() => save(true)}
              disabled={phase === 'saving'}
              accessibilityRole="button"
              style={({ pressed }) => [styles.btn, styles.btnInk, styles.btnWide, (pressed || phase === 'saving') && styles.pressed]}
            >
              <Text style={styles.btnInkText}>{phase === 'saving' ? 'Saving…' : 'Save & import contacts'}</Text>
            </Pressable>
            <Pressable track="work_setup_save_no_contacts" onPress={() => save(false)} disabled={phase === 'saving'} accessibilityRole="button" style={[styles.btn, styles.btnOutline, styles.btnWide]}>
              <Text style={styles.btnOutlineText}>Save without contacts</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      {/* Typing: free answers, or "Other" for a chip question. */}
      {phase === 'ask' && (!q.chips || typing) && (
        <View style={[styles.composer, { paddingBottom: Math.max(bottom, 10) }]}>
          <ChatComposer key={`${q.key}-${typing}`} placeholder={q.placeholder} inputLabel={q.placeholder} submitLabel="Send" onSubmit={(v) => answer(v)} />
          {typing && (
            <Text style={styles.back} onPress={() => setTyping(false)} suppressHighlighting accessibilityRole="button">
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

function Welcome({ first, onDone, styles, colors }: { first: string; onDone: () => void; styles: ReturnType<typeof makeStyles>; colors: ThemeColors }) {
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(pop, { toValue: 1, useNativeDriver: true, friction: 6 }).start();
    const t = setTimeout(onDone, 2400);
    return () => clearTimeout(t);
  }, [pop, onDone]);
  return (
    <Pressable track="work_setup_welcome" onPress={onDone} style={styles.welcome} accessibilityRole="button" accessibilityLabel={`Welcome to Ol-ga, ${first}. Continue`}>
      <Animated.View style={[styles.welcomeMark, { transform: [{ scale: pop }] }]}>
        <OlgaMark size={64} color={colors.text} />
      </Animated.View>
      <Text style={styles.welcomeTitle}>Welcome to Ol-ga, {first}</Text>
      <Text style={styles.welcomeSub}>Account created · Profile ready</Text>
    </Pressable>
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
    skip: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.text, marginLeft: 6 },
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

    welcome: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: colors.bg, padding: 24 },
    welcomeMark: { marginBottom: 12 },
    welcomeTitle: { fontFamily: fonts.headingExtraBold, fontSize: 22, fontWeight: semibold, color: colors.text, textAlign: 'center' },
    welcomeSub: { fontSize: 13, color: colors.muted },
  });
