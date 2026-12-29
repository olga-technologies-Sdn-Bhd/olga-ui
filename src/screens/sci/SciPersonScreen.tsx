import { useFocusEffect } from '@react-navigation/native';
import { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, ChevronLeft, User } from 'lucide-react-native';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { coreApi } from '../../api/core';
import { newIdempotencyKey } from '../../api/client';
import { Avatar } from '../../components/Avatar';
import { Pressable } from '../../components/Pressable';
import { useTopInset, useTabContentBottom } from '../../components/Screen';
import { useEvents } from '../../context/EventsContext';
import { useLive } from '../../context/LiveContext';
import { useKeyboardReveal } from '../../utils/useKeyboardReveal';
import { haptics } from '../../utils/haptics';
import { usePrefs } from '../../context/PrefsContext';
import { clearStepReminder, setStepReminder } from '../../reminders/stepReminder';
import { DueSheet } from './DueSheet';
import { dueLabel, isLate } from '../../reminders/due';
import type { ProfileBody, RelationshipInteraction, SciContact } from '../../api/types';
import { openLink } from '../../errors/openLink';
import { useAuth } from '../../context/AuthContext';
import { useSciSummaryState } from '../../sci/useSciSummaryState';
import { confirmedMeetingText, personDetails, sciExplanation, sciProgress, venueMapUrl } from '../../sci/personInfo';
import { HomeStackParamList } from '../../navigation/types';
import { layerColor, layerOf, sciContactTag } from '../../sci/layers';
import { connectionDetails, displayScore, humanize, interactionLabel, isHistory } from '../../sci/score';
import { refreshReminderContact, unavailableReminderContact } from '../../sci/reminderContact';
import { useQuickInvite } from '../../sci/useQuickInvite';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'SciPerson'>;

// Re-read the viewer-authorized profile on focus. Never reuse a previous
// person's details or show a cached intent after a visibility change.
export function useVisibleProfile(memberId?: string | null) {
  const [profile, setProfile] = useState<ProfileBody | null>(null);
  useFocusEffect(useCallback(() => {
    setProfile(null);
    if (!memberId) return;
    let current = true;
    coreApi.getMember(memberId).then(p => {
      if (current && p.member_id === memberId) setProfile(p);
    }).catch(() => {});
    return () => { current = false; };
  }, [memberId]));
  return profile?.member_id === memberId ? profile : null;
}

export function SciPersonScreen({ route, navigation }: Props) {
  const { contact: saved, role, ventureId, fromReminder } = route.params;
  const { memberId } = useAuth();
  const [lookup, setLookup] = useState<{ saved: SciContact; owner: string; contact: SciContact | null } | null>(null);
  useFocusEffect(useCallback(() => {
    if (!fromReminder || !memberId) return;
    let current = true;
    refreshReminderContact(saved).catch(() => null).then(contact => {
      if (current) setLookup({ saved, owner: memberId, contact });
    });
    return () => { current = false; setLookup(null); };
  }, [fromReminder, memberId, saved]));
  const result = lookup?.saved === saved && lookup.owner === memberId ? lookup : null;
  const unavailable = useMemo(() => unavailableReminderContact(saved), [saved]);
  const contact = fromReminder ? result?.contact ?? unavailable : saved;
  const notice = fromReminder && !result?.contact
    ? result ? 'Current SCI™ details are unavailable.' : 'Checking SCI™ details…'
    : undefined;
  const profile = useVisibleProfile(contact.lifecycle_state === 'CONNECTED' && !isHistory(contact) ? contact.contact_member_id : null);
  return <PersonPage key={contact.link_id} contact={contact} profile={profile} role={role || profile?.headline}
    reminderSource={fromReminder ? saved : undefined} reminderNotice={notice} ventureId={ventureId} navigation={navigation} />;
}

// What any screen needs to show a person this way (also the member page).
type Nav = {
  goBack: () => void;
  getParent: () => { navigate: (...args: any[]) => void } | undefined;
  getState?: () => { routes: { name: string; params?: object }[] };
};

export function PersonPage({
  contact: c,
  reminderSource,
  reminderNotice,
  role,
  ventureId,
  profile,
  liveEventId,
  discoveryScore,
  why: whyGiven,
  howMet: howMetGiven,
  onCommit,
  anonymous,
  navigation,
}: {
  contact: SciContact;
  reminderSource?: SciContact;
  reminderNotice?: string;
  role?: string;
  ventureId?: string;
  profile?: ProfileBody | null;
  liveEventId?: string;
  // Instead of what the network link says (a Go Live match).
  discoveryScore?: number;
  why?: string;
  howMet?: string;
  onCommit?: () => void;
  // Name not shown yet (before a Commit is accepted): the role is the title.
  anonymous?: boolean;
  navigation: Nav;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const [scrolled, setScrolled] = useState(false);
  const bottom = useTabContentBottom();
  const { prefs, setContactNote, initialPrivacy } = usePrefs();
  const contactNotes = prefs.contactNotes;
  const saved = contactNotes[c.link_id] ?? {};
  const [note, setNote] = useState(saved.note ?? '');
  const [step, setStep] = useState(saved.step ?? '');
  const { inviteState, invite } = useQuickInvite(ventureId);
  const { events } = useEvents();
  const { isLive, activeEvent, matches, eventWindow, primaryWant } = useLive();
  const { memberId: viewerId } = useAuth();
  const { displayedSummary, acceptSummary } = useSciSummaryState(viewerId);
  useFocusEffect(useCallback(() => {
    if (!viewerId) return;
    let current = true;
    coreApi.getSciSummary().then(summary => { if (current) acceptSummary(summary); }).catch(() => {});
    return () => { current = false; };
  }, [viewerId, acceptSummary]));
  const progress = sciProgress(displayedSummary);
  const explanation = reminderNotice ?? sciExplanation(c, !!anonymous);
  const [confirmed, setConfirmed] = useState<RelationshipInteraction | null>(null);
  const [history, setHistory] = useState<RelationshipInteraction[]>(c.last_interaction ? [c.last_interaction] : []);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    setConfirmed(null);
    if (anonymous || c.lifecycle_state !== 'CONNECTED' || !c.contact_member_id || isHistory(c)) return;
    setHistory(c.last_interaction ? [c.last_interaction] : []);
    setHistoryCursor(null);
    let current = true;
    coreApi.getContactInteractions(c.contact_member_id, { limit: 5 }).then(page => {
      if (current) {
        setHistory(page.items);
        setHistoryCursor(page.next_cursor ?? null);
        setConfirmed(page.latest_confirmed_meeting ?? page.items.find(item =>
          item.outcome_type === 'MEETING' && item.status === 'VERIFIED') ?? null);
      }
    }).catch(() => undefined);
    return () => { current = false; };
  }, [anonymous, c]));
  const loadHistory = async () => {
    if (!c.contact_member_id || !historyCursor) return;
    const page = await coreApi.getContactInteractions(c.contact_member_id, { cursor: historyCursor, limit: 5 }).catch(() => null);
    if (page) { setHistory(old => [...old, ...page.items.filter(item => !old.some(x => x.interaction_id === item.interaction_id))]); setHistoryCursor(page.next_cursor ?? null); }
  };

  const layer = layerOf(c);
  const ring = layer ? layerColor(layer.key, colors) : colors.line;
  const score = displayScore(c.score);
  const tag = c.projection_state === 'UNAVAILABLE' ? null : sciContactTag(c);
  const first = anonymous ? 'them' : c.label.split(/\s+/)[0];

  const [connectionDetailsState, setMet] = useState<{ conversationId: string; source: string; mapUrl: string | null } | null>(null);
  const connectedMemberId = reminderSource && (c.lifecycle_state !== 'CONNECTED' || isHistory(c)) ? null : c.contact_member_id;
  const met = connectedMemberId ? connectionDetailsState : null;
  useEffect(() => {
    setMet(null);
    const memberId = connectedMemberId;
    if (!memberId) return;
    let live = true;
    async function loadConnection() {
      const connections = await coreApi.getConnectionsFresh().catch(() => reminderSource ? [] : coreApi.getConnections()).catch(() => []);
      if (!live) return;
      const connection = connections.find(x => x.member_id === memberId && x.status === 'ACTIVE');
      const origin = connection?.connection_source;
      // Older servers only provide event context through the conversation.
      const meeting = origin || reminderSource ? undefined : (await coreApi.getMeetings().catch(() => null))?.items.find(x => x.member_id === memberId);
      const conversationId = connection?.conversation_id ?? meeting?.conversation_id;
      if (!live || !conversationId) return;
      const eventId = connection?.event_id ?? meeting?.plan?.event_id;
      const event = events?.find(x => x.event_id === eventId);
      const venue = connection?.event_venue || event?.venue;
      const city = connection?.event_venue_city;
      const eventLabel = [connection?.event_name || event?.name, venue, city].filter(Boolean).join(' · ');
      const source = connectionDetails(origin ?? (eventId ? 'EVENT' : undefined), connection?.connected_at, eventLabel);
      setMet({ conversationId, source, mapUrl: venueMapUrl(venue, city) });
    }
    void loadConnection();
    return () => {
      live = false;
    };
  }, [connectedMemberId, events, reminderSource]);

  const event = liveEventId ? events?.find(e => e.event_id === liveEventId) : undefined;
  const liveMatch = liveEventId && isLive && activeEvent?.eventId === liveEventId && eventWindow?.eventId === liveEventId
    && matches?.some(card => card.match.member_id === c.contact_member_id);
  const matchContext = liveMatch && activeEvent ? 'Current Go Live match at ' + activeEvent.name : howMetGiven;
  const howMet = met?.source ?? ([matchContext, event?.venue].filter(Boolean).join(' · ')
    || (c.lifecycle_state === 'CONNECTED' ? 'Connected on Ol-ga' : c.projection_state === 'UNAVAILABLE' ? 'On Ol-ga' : 'From your contacts'));
  const mapUrl = met ? met.mapUrl : venueMapUrl(event?.venue);
  const connected = !anonymous && !isHistory(c) && (c.lifecycle_state === 'CONNECTED' || !!met);
  const details = personDetails(profile ?? null, connected, liveMatch ? eventWindow?.want ?? primaryWant : primaryWant);
  const about = profile?.professional_summary?.trim();
  const outcome = connected ? confirmedMeetingText(confirmed) : null;
  const why = whyGiven
    ? whyGiven
    : c.reason_code === 'AWAITING_SCORE'
    ? 'Your SCI™ match will appear when enough information is available.'
    : c.reason_code
    ? humanize(c.reason_code)
    : score !== null
      ? `A ${score}% match with what you're looking for${c.is_estimated ? ', estimated from their profile or contact details' : ''}.`
      : null;

  // Saved as you type (a moment after you stop), and when you leave.
  const latest = useRef({ note, step });
  latest.current = { note, step };
  useEffect(() => {
    const t = setTimeout(() => setContactNote(c.link_id, { note: note.trim(), step: step.trim() }), 500);
    return () => clearTimeout(t);
  }, [note, step, c.link_id, setContactNote]);
  useEffect(
    () => () => setContactNote(c.link_id, { note: latest.current.note.trim(), step: latest.current.step.trim() }),
    [c.link_id, setContactNote]
  );
  const saveNote = () => setContactNote(c.link_id, { note: note.trim() });
  const saveStep = () => setContactNote(c.link_id, { step: step.trim() });
  const [picking, setPicking] = useState(false);
  // The reminder follows the saved step: set while it has a date and isn't
  // done, moved when the date or the text changes, removed otherwise.
  const remindStep = saved.step && !saved.stepDone ? saved.step : '';
  useEffect(() => {
    if (initialPrivacy === undefined) return;
    if (remindStep && saved.due) void setStepReminder(viewerId, c.link_id, saved.due);
    else void clearStepReminder(viewerId, c.link_id);
  }, [viewerId, initialPrivacy, c.link_id, remindStep, saved.due]);
  const stepInput = useRef<ComponentRef<typeof TextInput>>(null);
  // Keeps the field you're typing in above the keyboard.
  const keyboard = useKeyboardReveal<ComponentRef<typeof ScrollView>>();
  const reveal = keyboard.onFocusField;

  const message = () => {
    if (!met || !c.contact_member_id) return;
    // Opened from that chat: just go back to it.
    const routes = navigation.getState?.().routes ?? [];
    const prev = routes[routes.length - 2];
    if (prev?.name === 'Conversation' && (prev.params as { conversationId?: string } | undefined)?.conversationId === met.conversationId) return navigation.goBack();
    navigation.getParent()?.navigate('ChatTab', { screen: 'Conversation', params: { conversationId: met.conversationId, memberId: c.contact_member_id }, initial: false });
  };
  const invited = inviteState[c.link_id] === 'sent' || c.lifecycle_state === 'INVITED';

  return (
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        ref={keyboard.scrollRef}
        onScroll={(e) => {
          keyboard.onScroll(e);
          const past = e.nativeEvent.contentOffset.y > 60;
          if (past !== scrolled) setScrolled(past);
        }}
        scrollEventThrottle={32} contentContainerStyle={{ paddingBottom: bottom }} keyboardShouldPersistTaps="handled">
        {/* Tall enough that the photo starts below the back button on any status bar. */}
        <LinearGradient colors={[ring.startsWith('#') && ring.length === 7 ? `${ring}40` : colors.accentFill, colors.bg]} style={[styles.band, { height: topInset + 120 }]} />
        <View style={styles.body}>
          <View style={[styles.avatarRing, { borderColor: ring }]}>
            {anonymous ? (
              <View style={styles.anon}>
                <User size={40} color={colors.muted} strokeWidth={1.8} />
              </View>
            ) : (
              <Avatar initials={initialsOf(c.label)} memberId={c.contact_member_id || undefined} size="xl" />
            )}
          </View>
          <View style={styles.nameRow}>
            <View style={styles.flex}>
              <Text style={styles.name}>{c.label}</Text>
              {!!role && <Text style={styles.role}>{role}</Text>}
            </View>
            {score !== null && <Text style={[styles.score, c.is_estimated && { color: colors.muted }]}>{score}% SCI™ match</Text>}
          </View>
          {typeof discoveryScore === 'number' && Number.isFinite(discoveryScore) && (
            <Text style={styles.role}>Discovery relevance {Math.round(Math.max(0, Math.min(1, discoveryScore)) * 100)}%. SCI™ uses a separate match score.</Text>
          )}
          {!!tag && (
            <View style={styles.tags}>
              <View style={[styles.tag, { backgroundColor: colors.accentFill }]}>
                <Text style={[styles.tagText, layer && { color: ring }]}>{tag}</Text>
              </View>
              {c.counts_in_sci && (
                <View style={[styles.tag, styles.tagPositive]}>
                  <Text style={[styles.tagText, { color: colors.positive }]}>Counts in your SCI™</Text>
                </View>
              )}
            </View>
          )}

          {!!progress && <Text style={styles.value}>{progress}</Text>}
          {!!explanation && <Text style={styles.hint}>{explanation}</Text>}
          {anonymous && <Text style={styles.hint}>Their name appears when you both accept.</Text>}

          {!!why && (
            <View style={styles.why}>
              <Text style={styles.whyLabel}>{anonymous ? 'Why they’re relevant now' : `Why ${first} is relevant now`}</Text>
              <Text style={styles.whyText}>{why}</Text>
            </View>
          )}

          {details.map((d) => (
            <View key={d.label}>
              <Text style={styles.label}>{d.label}</Text>
              <Text style={styles.value}>{d.value}</Text>
            </View>
          ))}

          {!!about && (
            <>
              <Text style={styles.label}>About</Text>
              <Text style={styles.value}>{about}</Text>
            </>
          )}

          {!reminderNotice && (
            <>
              <Text style={styles.label}>{liveEventId && !met ? 'Event' : 'How you met'}</Text>
              <Text style={styles.value}>
                {howMet}
                {!!mapUrl && <Text accessibilityRole="link" style={{ color: colors.brand }} onPress={() => openLink(mapUrl)}> · Open map</Text>}
              </Text>
            </>
          )}
          {history.length > 0 && !anonymous && (!reminderSource || !!connectedMemberId) && (
            <>
              <Text style={styles.label}>Last interaction and history</Text>
              {history.map(item => (
                <View key={item.interaction_id}>
                  <Text style={styles.value}>{interactionLabel(item)}</Text>
                  {!!prefs.meetingNotes[item.interaction_id] && (
                    <Text style={styles.value}>Private note · {prefs.meetingNotes[item.interaction_id]}</Text>
                  )}
                  <Text style={styles.private}>{new Date(item.occurred_at).toLocaleDateString()}{item.event_name ? ` · ${item.event_name}` : ''}</Text>
                </View>
              ))}
              {historyCursor && <Text accessibilityRole="button" onPress={loadHistory} style={styles.value}>View more history</Text>}
            </>
          )}

          <Text style={styles.label}>Outcome</Text>
          {!!outcome && <Text style={styles.value}>{outcome}</Text>}
          <TextInput
            value={note}
            onChangeText={setNote}
            onEndEditing={saveNote}
            onBlur={saveNote}
            onFocus={reveal}
            placeholder={`Only you see this. What matters about ${first}?`}
            placeholderTextColor={colors.muted}
            multiline
            style={styles.notes}
            accessibilityLabel="Outcome"
          />

          <Text style={styles.label}>Next step</Text>
          <Text style={styles.hint}>A reminder for you: what to do next with {first}. Tick it when it's done.</Text>
          <View style={styles.step}>
            <Pressable
              track="sci_step_done"
              onPress={() => {
                // Nothing written yet: start writing instead.
                if (!step.trim()) return stepInput.current?.focus();
                haptics.tick();
                setContactNote(c.link_id, { step: step.trim(), stepDone: !saved.stepDone });
              }}
              hitSlop={12}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: !!saved.stepDone }}
              accessibilityLabel={saved.stepDone ? 'Done. Tap to mark not done' : 'Mark as done'}
              style={[styles.box, saved.stepDone && { backgroundColor: colors.accent, borderColor: colors.accent }]}
            >
              {saved.stepDone && <Check size={14} color={colors.onBrand} strokeWidth={3} />}
            </Pressable>
            <TextInput
              ref={stepInput}
              value={step}
              onChangeText={(t) => {
                setStep(t);
                // A new step starts not done.
                if (saved.stepDone) setContactNote(c.link_id, { stepDone: false });
              }}
              onEndEditing={saveStep}
              onBlur={saveStep}
              onFocus={reveal}
              placeholder={`e.g. Send ${first} the deck`}
              placeholderTextColor={colors.muted}
              style={[styles.stepInput, saved.stepDone && styles.done]}
              accessibilityLabel="Next step"
            />
            {!!step.trim() && (
              <Pressable
                track="sci_step_due"
                onPress={() => {
                  saveStep();
                  // Close the keyboard, or it comes back when the sheet closes.
                  stepInput.current?.blur();
                  setPicking(true);
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={saved.due ? `Due ${dueLabel(saved.due)}. Change` : 'Add a due date'}
                style={styles.due}
              >
                <Text style={[styles.dueText, isLate(saved.due, saved.stepDone) && { color: colors.danger }]}>
                  {saved.due ? `Due ${dueLabel(saved.due)}` : '+ Due'}
                </Text>
              </Pressable>
            )}
          </View>
          {saved.stepDone && (
            <Text
              style={styles.again}
              onPress={() => {
                setStep('');
                setContactNote(c.link_id, { step: '', stepDone: false, due: undefined });
                setTimeout(() => stepInput.current?.focus(), 50);
              }}
              accessibilityRole="button"
              suppressHighlighting
            >
              Done. Add the next one
            </Text>
          )}
          <Text style={styles.private}>Notes and next steps stay on this phone.</Text>
          <DueSheet
            visible={picking}
            due={saved.due}
            onClose={() => setPicking(false)}
            onSave={(due) => {
              setPicking(false);
              setContactNote(c.link_id, { due, who: { contact: reminderSource ?? c, role } });
            }}
          />

          <View style={styles.actions}>
            {met && c.lifecycle_state === 'CONNECTED' && c.contact_member_id && isLive && activeEvent && !anonymous && (
              <Pressable track="sci_meet_again" onPress={() => navigation.getParent()?.navigate('GoLiveTab', { screen: 'Commit', params: { memberId: c.contact_member_id, meetAgain: true, displayName: c.label, attemptId: newIdempotencyKey() } })} accessibilityRole="button" style={[styles.btn, styles.btnOutline]}>
                <Text style={styles.btnOutlineText}>Meet again</Text>
              </Pressable>
            )}
            {reminderNotice ? null : onCommit && !met ? (
              <Pressable track="person_commit" onPress={onCommit} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.btnInk, pressed && styles.pressed]}>
                <Text style={styles.btnInkText}>Commit</Text>
              </Pressable>
            ) : met ? (
              <Pressable track="sci_message" onPress={message} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.btnInk, pressed && styles.pressed]}>
                <Text style={styles.btnInkText}>Message</Text>
              </Pressable>
            ) : (c.lifecycle_state === 'ESTIMATED' && c.can_invite) || c.lifecycle_state === 'INVITED' ? (
              <Pressable
                track="sci_invite"
                onPress={() => invite(c.link_id)}
                disabled={invited || inviteState[c.link_id] === 'sending'}
                accessibilityRole="button"
                style={({ pressed }) => [styles.btn, styles.btnInk, (invited || pressed) && styles.pressed]}
              >
                <Text style={styles.btnInkText}>{invited ? 'Invited' : inviteState[c.link_id] === 'sending' ? 'Inviting…' : 'Invite to Ol-ga'}</Text>
              </Pressable>
            ) : (
              <Text style={styles.private}>You can Commit to {first} when you're both live at an event.</Text>
            )}
          </View>
        </View>
      </ScrollView>
      {/* Stays put while the page scrolls; turns into a bar with the name once the header has gone. */}
      <View style={[styles.topBar, { paddingTop: topInset + 8 }, scrolled && styles.topBarSolid]} pointerEvents="box-none">
        <Pressable track="back" onPress={() => navigation.goBack()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
          <ChevronLeft size={22} color={colors.text} strokeWidth={2.2} />
        </Pressable>
        {scrolled && (
          <Text style={styles.topName} numberOfLines={1}>
            {c.label}
          </Text>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    band: { paddingHorizontal: 16 },
    topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
    topBarSolid: { backgroundColor: colors.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    topName: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    back: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
    body: { paddingHorizontal: 20, marginTop: -64, gap: 4 },
    anon: { width: 96, height: 96, borderRadius: 48, backgroundColor: colors.accentFill, alignItems: 'center', justifyContent: 'center' },
    avatarRing: { alignSelf: 'flex-start', padding: 2, borderRadius: 60, borderWidth: 2.5, backgroundColor: colors.bg },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
    name: { fontFamily: fonts.headingExtraBold, fontSize: 21, fontWeight: semibold, color: colors.text },
    role: { fontSize: 13, color: colors.muted, marginTop: 1 },
    score: { fontFamily: fonts.headingExtraBold, fontSize: 24, fontWeight: semibold, color: colors.positive },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
    tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
    tagPositive: { backgroundColor: colors.accentFill },
    tagText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.text },
    why: { marginTop: 12, padding: 14, borderRadius: 14, backgroundColor: '#0F1419', gap: 4 },
    whyLabel: { fontFamily: fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', fontWeight: semibold, color: '#8B98A5' },
    whyText: { fontSize: 13.5, lineHeight: 19, color: '#FFFFFF' },
    label: { fontFamily: fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', fontWeight: semibold, color: colors.text, marginTop: 14 },
    value: { fontSize: 13.5, color: colors.text, marginTop: 2 },
    notes: { marginTop: 4, minHeight: 56, padding: 12, borderRadius: 12, backgroundColor: colors.accentFill, fontSize: 13.5, lineHeight: 19, color: colors.text, textAlignVertical: 'top' },
    step: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, paddingHorizontal: 12, minHeight: 46, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline },
    box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    hint: { fontSize: 12, color: colors.muted, marginTop: 1 },
    due: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: colors.accentFill },
    dueText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.text },
    again: { fontFamily: fonts.bodyBold, fontSize: 12.5, fontWeight: semibold, color: colors.accent, marginTop: 6 },
    stepInput: { flex: 1, fontSize: 13.5, color: colors.text, paddingVertical: 8 },
    done: { textDecorationLine: 'line-through', color: colors.muted },
    private: { fontSize: 11.5, color: colors.muted, marginTop: 6 },
    actions: { flexDirection: 'row', gap: 10, marginTop: 18 },
    btn: { flex: 1, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
    btnOutline: { borderWidth: 1, borderColor: colors.outline, backgroundColor: colors.bg },
    btnOutlineText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.text },
    btnInk: { backgroundColor: colors.ink },
    btnInkText: { fontFamily: fonts.bodyBold, fontSize: 14, fontWeight: semibold, color: colors.onInk },
    pressed: { opacity: 0.6 },
  });
