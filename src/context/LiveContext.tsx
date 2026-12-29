import { ShieldAlert } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError, getMemberId, newIdempotencyKey, REQUEST_CANCELLED, withRetries } from '../api/client';
import { coreApi } from '../api/core';
import { checkSharingTarget, findMatches, GENERAL_CONTEXT, liveMinutes, MatchCard, MatchingError, stopGeneralSharing } from '../api/matching';
import type { ConsentDecision, LiveModeSession, LiveStatus } from '../api/types';
import {
  LIVE_MODE_DURATION_MINUTES,
  PRESENCE_DEFAULT_CELL,
  PRESENCE_INTERVAL_MS,
} from '../config/env';
import { useAuth } from './AuthContext';
import { useEvents } from './EventsContext';
import { MatchFilters, usePrefs } from './PrefsContext';
import { showDialog } from '../components/DialogHost';
import { pushOnGoLive } from '../push/askPush';

type ActiveEvent = { eventId: string; name: string; endsAt: string; liveCount?: number } | null;

// The session that just ended, for the "Live session ended" summary. startedAt
// is only known when this phone started it.
export type EndedSession = { eventId: string; eventName: string; startedAt?: number; endedAt: number };

// What goLive() couldn't do, in terms the screen can act on. The server
// checks in this order: event, duration, registration, consent, event
// window, live_mode_enabled.
export type GoLiveBlocker =
  | 'CONSENT_REQUIRED' // ask the user, then recordConsentDecision('LIVE_MODE', 'GRANTED') and retry
  | 'REGISTRATION_REQUIRED'
  | 'EVENT_NOT_ACTIVE'
  | 'LIVE_MODE_NOT_ENABLED'
  | 'EVENT_NOT_FOUND' // cancelled or unpublished by an admin
  | 'TAKEN_OFFLINE'; // member's profile is no longer ACTIVE (admin action)

const BLOCKERS: Record<string, GoLiveBlocker> = {
  LIVE_MODE_CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  EVENT_REGISTRATION_REQUIRED: 'REGISTRATION_REQUIRED',
  EVENT_NOT_LIVE: 'EVENT_NOT_ACTIVE',
  EVENT_NOT_ACTIVE: 'EVENT_NOT_ACTIVE', // pre-Core #27 name
  LIVE_MODE_DISABLED: 'LIVE_MODE_NOT_ENABLED',
  LIVE_MODE_NOT_ENABLED: 'LIVE_MODE_NOT_ENABLED', // pre-Core #27 name
  EVENT_NOT_FOUND: 'EVENT_NOT_FOUND',
  MEMBER_NOT_ACTIVE: 'TAKEN_OFFLINE',
  PROFILE_NOT_FOUND: 'TAKEN_OFFLINE',
  MEMBER_NOT_REGISTERED: 'TAKEN_OFFLINE',
};

// Codes meaning the member's profile is no longer ACTIVE.
const OFFLINE_CODES = ['MEMBER_NOT_ACTIVE', 'PROFILE_NOT_FOUND', 'MEMBER_NOT_REGISTERED'];

// Consents the app asks for before Go Live. MATCHING: matching only
// considers members who granted it (requester and candidates).
export type ConsentPurpose = 'LIVE_MODE' | 'MATCHING';

// What checkConsent() found:
// GRANTED: already on record, don't ask. ASK: never answered, denied or withdrawn.
// NO_POLICY: 404 CONSENT_POLICY_NOT_ACTIVE, nothing to agree to; don't block.
// UNKNOWN: couldn't check (offline, server error); carry on and let the
// server decide (Live Mode still answers 403 LIVE_MODE_CONSENT_REQUIRED).
export type ConsentStatus = 'GRANTED' | 'ASK' | 'NO_POLICY' | 'UNKNOWN';

const TAKEN_OFFLINE_MESSAGE = "You've been taken offline. Contact support if you think this is a mistake.";

type LiveState = {
  updateVisibility: (change: Partial<{ paused: boolean; commitFrom: LiveStatus['commit_from'] }>) => Promise<void>;
  refreshStatus: () => Promise<void>;
  visibilityConfirmed: boolean;
  activeEvent: ActiveEvent;
  setActiveEvent: (event: ActiveEvent) => void;
  // Live while the server session's active_until is in the future.
  isLive: boolean;
  activeUntil: Date | null;
  eventWindow: import('../reminders/liveExpiry').LiveWindow | null;
  generalWindow: import('../reminders/liveExpiry').LiveWindow | null;
  clockOffset: number;
  // Starts (or extends) Live Mode for activeEvent. Resolves with a blocker
  // the screen should handle, or null when live. Throws ApiError otherwise.
  goLive: () => Promise<GoLiveBlocker | null>;
  // The member's current decision for the active policy (GET
  // /v1/consent-policies/{purpose} current_decision). GRANTED is cached.
  checkConsent: (purpose: ConsentPurpose) => Promise<ConsentStatus>;
  // Records a decision for the active policy version. screen: where it was
  // asked, kept as evidence (default: Go Live). Throws ApiError.
  recordConsentDecision: (purpose: ConsentPurpose, decision: Exclude<ConsentDecision, 'WITHDRAWN'>, screen?: string) => Promise<void>;
  stopLive: () => Promise<void>;
  // GOL-02: adds minutes to the live session (same matches). Resolves with
  // 'EXTENDED', 'AT_EVENT_END' (already runs to the event's end, so nothing
  // changed) or 'ENDED' (the session had already finished). Throws otherwise.
  extendLive: (minutes: number) => Promise<'EXTENDED' | 'AT_EVENT_END' | 'ENDED'>;
  // What the member is looking for (Home "Your intent"); saved as the WANT
  // intent for the active event when matching runs.
  intentText: string;
  primaryOffer: string;
  primaryWant: string;
  eventWant: (eventId: string) => string;
  setEventWant: (eventId: string, text: string) => void;
  applyGoals: (offer: string, want: string) => void;
  setIntentText: (text: string) => void;
  // Latest matches for the active event; null until matching has run.
  matches: MatchCard[] | null;
  // Saves the intent and runs a match request (src/api/matching.ts).
  // Throws MatchingError (CONSENT_DENIED when the member declined MATCHING)
  // / ApiError; keeps the previous matches on failure. Pass `next` with values
  // set in the same tick (state isn't updated until the next render).
  runMatching: (next?: { intentText?: string; minMatch?: number; timeoutMs?: number }) => Promise<MatchCard[]>;
  // Go Live > Anywhere (general matching): no event or session. Shares the
  // same intentText as the general WANT, and the profile offer, until
  // generalUntil; then finds members anywhere. Event filters don't apply.
  generalMatches: MatchCard[] | null;
  // Sharing until (null: not sharing). From the server: refreshGeneral().
  generalUntil: Date | null;
  // How long the next share lasts (5–120 minutes), chosen before sharing.
  generalDurationMs: number;
  setGeneralDurationMs: (ms: number) => void;
  // Starts sharing (or searches again while sharing). Throws as runMatching.
  runGeneralMatching: () => Promise<MatchCard[]>;
  stopGeneral: () => Promise<void>;
  // Reads whether this member is sharing, and fills intentText when empty.
  refreshGeneral: () => Promise<void>;
  // Board 09: Pass is silent and only ever stored on this phone.
  passedIds: string[];
  pass: (memberId: string) => void;
  // Members this phone has sent a Commit to in the active event.
  committedIds: string[];
  markCommitted: (memberId: string) => void;
  lastEnded: EndedSession | null;
  clearEnded: () => void;
  // Board 07: while live the intent can be changed once per session.
  canEditIntent: boolean;
  markIntentEdited: () => void;
  // Saved on the phone per member (PrefsContext).
  filters: MatchFilters;
  setFilters: (filters: MatchFilters) => void;
};

const LiveContext = createContext<LiveState | undefined>(undefined);

function logApiError(action: string, e: unknown) {
  if (e instanceof ApiError) console.warn(`${action} failed (${e.code}), correlation_id=${e.correlationId ?? 'none'}`);
}

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const { memberId } = useAuth();
  const { getEvent, isGone, markGone, refresh: refreshEvents } = useEvents();
  const [selectedEvent, setActiveEvent] = useState<ActiveEvent>(null);
  // Always render the latest admin-edited name/times for the selected event.
  const latest = selectedEvent ? getEvent(selectedEvent.eventId) : undefined;
  const activeEvent: ActiveEvent = useMemo(
    () =>
      selectedEvent && latest
        ? { ...selectedEvent, name: latest.name, endsAt: latest.ends_at, liveCount: latest.live_count }
        : selectedEvent,
    [selectedEvent, latest]
  );
  const [session, setSession] = useState<LiveModeSession | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const {
    initialPrivacy,
    prefs: { filters, liveDuration },
    setPrivacy,
    setFilters,
    completeTip,
  } = usePrefs();
  const statusRevision = useRef(0);
  const statusRef = useRef<LiveStatus | null>(null);
  const [visibilityConfirmed, setVisibilityConfirmed] = useState(false);
  const eventBusy = useRef(false);
  const savingPrivacy = useRef(false);
  const serverOffset = useRef(0);
  const sessionRef = useRef<LiveModeSession | null>(null);
  const eventSearch = useRef<{ controller: AbortController; done: Promise<MatchCard[]> } | null>(null);
  const generalSearch = useRef<{ shareId: string; controller: AbortController; done: Promise<MatchCard[]> } | null>(null);
  const generalRevision = useRef(0);
  const generalStopping = useRef(false);
  const eventStopping = useRef(false);
  const [primaryWant, setPrimaryWant] = useState('');
  const [primaryOffer, setPrimaryOffer] = useState('');
  const [generalDraft, setIntentText] = useState('');
  const [eventDraft, setEventDraft] = useState<{ id: string; text: string } | null>(null);
  const applyGoals = useCallback((offer: string, want: string) => {
    if (!want) { setIntentText(''); setEventDraft(null); }
    setPrimaryOffer(offer);
    setPrimaryWant(want);
  }, []);
  const intentText = generalDraft || primaryWant;
  const eventWant = useCallback((id: string) => eventDraft?.id === id ? eventDraft.text : primaryWant, [eventDraft, primaryWant]);
  const setEventWant = useCallback((id: string, text: string) => setEventDraft({ id, text }), []);
  const [intentEditSession, setIntentEditSession] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchCard[] | null>(null);
  const [generalMatches, setGeneralMatches] = useState<MatchCard[] | null>(null);
  // Capture the grant represented by the rendered Stop action. A later poll
  // may update statusRef while Bluetooth is being switched off.
  // Remember only the Want accepted for this session, never an unsaved editor draft.
  const [eventPublished, setEventPublished] = useState<{ id: string; want: string }>();
  const [generalPublished, setGeneralPublished] = useState<{ id: string; want: string }>();
  const [displayedShareId, setDisplayedShareId] = useState<string>();
  const [generalUntil, setGeneralUntil] = useState<Date | null>(null);
  const [generalDurationMs, setGeneralDurationMs] = useState(60 * 60_000);

  const [passedIds, setPassedIds] = useState<string[]>([]);
  const [committedIds, setCommittedIds] = useState<string[]>([]);
  // Latest known consent decisions for this member (from GET or our POST).
  const decisions = useRef<Partial<Record<ConsentPurpose, string>>>({});

  const [lastEnded, setLastEnded] = useState<EndedSession | null>(null);
  const startedAt = useRef<{ id: string; at: number } | null>(null);
  const eventRef = useRef<ActiveEvent>(null);
  useEffect(() => {
    if (activeEvent || !sessionRef.current) eventRef.current = activeEvent;
  }, [activeEvent]);
  const applySession = useCallback((next: LiveModeSession | null) => {
    const previous = sessionRef.current;
    if (previous && !next) {
      setEventDraft(null);
      setEventPublished(undefined);
      eventSearch.current?.controller.abort();
      setMatches(null);
      const started = startedAt.current?.id === previous.session_id ? startedAt.current.at : undefined;
      const name = eventRef.current?.eventId === previous.event_id ? eventRef.current.name : '';
      setLastEnded({ eventId: previous.event_id, eventName: name, startedAt: started, endedAt: Date.now() });
    }
    if (next) setLastEnded(null);
    sessionRef.current = next;
    setSession(next);
  }, []);

  const applyStatus = useCallback((status: LiveStatus) => {
    if (status.general_share_id && generalSearch.current && status.general_share_id !== generalSearch.current.shareId)
      generalSearch.current.controller.abort();
    setDisplayedShareId(status.general_until ? status.general_share_id : undefined);
    const previousShare = statusRef.current?.general_share_id;
    if (!status.general_until) setGeneralPublished(undefined);
    if (previousShare && previousShare !== status.general_share_id) {
      setIntentText('');
      setGeneralMatches(null);
      if (generalSearch.current?.shareId === previousShare) generalSearch.current.controller.abort();
    }
    statusRef.current = status;
    serverOffset.current = Date.parse(status.server_time) - Date.now();
    setNow(Date.now() + serverOffset.current);
    setVisibilityConfirmed(true);
    setPrivacy({ paused: status.paused, commitFrom: status.commit_from });
    const restored = status.sessions[0] ?? null;
    if (restored?.session_id !== sessionRef.current?.session_id ||
        restored?.active_until !== sessionRef.current?.active_until || restored?.e_tag !== sessionRef.current?.e_tag) {
      if (restored) {
        const known = getEvent(restored.event_id);
        setActiveEvent({ eventId: restored.event_id, name: known?.name ?? 'Live event',
          endsAt: known?.ends_at ?? restored.active_until, liveCount: known?.live_count });
      }
      applySession(restored);
    }
    const until = status.general_until ? new Date(status.general_until) : null;
    setGeneralUntil(prev => prev?.getTime() === until?.getTime() ? prev : until);
    if (!until) setGeneralMatches(null);
    if (status.paused) {
      generalRevision.current++;
      generalSearch.current?.controller.abort();
    }
  }, [applySession, getEvent, setPrivacy]);

  // Import a private device choice only when the server has never recorded an audience.
  useEffect(() => {
    if (!memberId || initialPrivacy?.showIntent !== false) return;
    let cancelled = false;
    void (async () => {
      const field = (await coreApi.intentVisibility()).items.find(item => item.field_code === 'INTENT');
      if (cancelled || getMemberId() !== memberId || field?.e_tag !== '"0"') return;
      await coreApi.saveIntentVisibility(false, field.e_tag);
      if (!cancelled && getMemberId() === memberId) setPrivacy({ showIntent: false });
    })().catch(e => logApiError('Import intent audience', e));
    return () => { cancelled = true; };
  }, [initialPrivacy, memberId, setPrivacy]);

  const refreshStatus = useCallback(async () => {
    if (!memberId || initialPrivacy === undefined || eventBusy.current || eventStopping.current || savingPrivacy.current || generalStopping.current) return;
    const id = ++statusRevision.current;
    try {
      let status = await coreApi.liveStatus();
      if (id !== statusRevision.current || getMemberId() !== memberId) return;
      // Migration 028 and legacy phones can create a sharing row before the first privacy write.
      const unmanaged = status.privacy_initialized === false || status.e_tag === '"0"';
      if (initialPrivacy && unmanaged && (initialPrivacy.paused || initialPrivacy.commitFrom !== 'fits')) {
        try {
          status = await coreApi.saveLivePreferences(initialPrivacy.paused || status.paused,
            status.commit_from === 'fits' ? initialPrivacy.commitFrom : status.commit_from, status.e_tag);
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 412) || getMemberId() !== memberId) throw e;
          status = await coreApi.liveStatus();
          if (!status.privacy_initialized) throw e;
        }
      }
      if (id === statusRevision.current && getMemberId() === memberId) applyStatus(status);
    } catch (e) {
      if (id === statusRevision.current) setVisibilityConfirmed(false);
      logApiError('Live status', e);
    }
  }, [memberId, applyStatus, initialPrivacy]);

  const updateVisibility = useCallback(async (change: Partial<{ paused: boolean; commitFrom: LiveStatus['commit_from'] }>) => {
    if (savingPrivacy.current) throw new Error('Saving visibility');
    savingPrivacy.current = true;
    statusRevision.current++;
    if (change.paused) {
      generalRevision.current++;
      generalSearch.current?.controller.abort();
      eventSearch.current?.controller.abort();
    }
    try {
      const current = statusRef.current ?? await coreApi.liveStatus();
      if (!memberId || getMemberId() !== memberId) throw new Error('Session changed');
      const result = await coreApi.saveLivePreferences(change.paused ?? current.paused,
        change.commitFrom ?? current.commit_from, current.e_tag);
      if (getMemberId() === memberId) applyStatus(result);
    } finally {
      savingPrivacy.current = false;
      void refreshStatus();
    }
  }, [memberId, applyStatus, refreshStatus]);

  useEffect(() => {
    if (!generalUntil) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = () => {
      const left = generalUntil.getTime() - Date.now() - serverOffset.current;
      if (left > 0) {
        timer = setTimeout(expire, Math.min(left, 2_147_483_647));
        return;
      }
      generalRevision.current++;
      generalSearch.current?.controller.abort();
      const previous = statusRef.current;
      if (previous?.general_until && Date.parse(previous.general_until) <= Date.now() + serverOffset.current) {
        statusRef.current = { ...previous, general_until: undefined, general_share_id: undefined };
      }
      setDisplayedShareId(undefined);
      setGeneralPublished(undefined);
      setGeneralUntil(null);
      setIntentText('');
      setGeneralMatches(null);
    };
    expire();
    return () => { if (timer !== undefined) clearTimeout(timer); };
  }, [generalUntil]);

  const activeUntil = session ? new Date(session.active_until) : null;
  const isLive = Boolean(activeUntil && activeUntil.getTime() > now);

  // Update at the actual deadline so a fresh session can start immediately.
  useEffect(() => {
    if (!session) return;
    const update = () => setNow(Date.now() + serverOffset.current);
    update();
    const timer = setInterval(update, 10000);
    const expiry = setTimeout(update, Math.max(0, Date.parse(session.active_until) - Date.now() - serverOffset.current));
    return () => { clearInterval(timer); clearTimeout(expiry); };
  }, [session]);

  // Session ended by time: drop it.
  useEffect(() => {
    if (session && !isLive) applySession(null);
  }, [session, isLive, applySession]);

  // Signing out or switching member ends the local session and its matches.
  useEffect(() => {
    eventSearch.current?.controller.abort();
    generalSearch.current?.controller.abort();
    generalRevision.current++;
    applySession(null);
    setLastEnded(null);
    setMatches(null);
    setGeneralMatches(null);
    setGeneralUntil(null);
    decisions.current = {};
    statusRevision.current++;
    setDisplayedShareId(undefined);
    statusRef.current = null;
    setIntentText('');
    setPrimaryOffer('');
    setPrimaryWant('');
    setEventPublished(undefined);
    setGeneralPublished(undefined);
    setEventDraft(null);
    setVisibilityConfirmed(false);
    setActiveEvent(null);
    return () => {
      eventSearch.current?.controller.abort();
      generalSearch.current?.controller.abort();
      generalRevision.current += 1;
    };
  }, [memberId, applySession]);

  useEffect(() => {
    if (!memberId) return;
    const read = () => {
      if (AppState.currentState === 'active') void refreshStatus();
    };
    void refreshStatus();
    const timer = setInterval(read, 30000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') read(); });
    return () => { statusRevision.current += 1; clearInterval(timer); listener.remove(); };
  }, [memberId, refreshStatus]);

  // Matches (and passes) belong to one event.
  useEffect(() => {
    eventSearch.current?.controller.abort();
    setMatches(null);
    setPassedIds([]);
    setCommittedIds([]);
  }, [activeEvent?.eventId]);

  // Event cancelled/unpublished by an admin (gone from GET /v1/events, or a
  // 404 EVENT_NOT_FOUND): drop local live state; Go Live shows "pick an event".
  const selectedId = selectedEvent?.eventId;
  const selectedGone = selectedId ? isGone(selectedId) : false;
  useEffect(() => {
    if (!selectedGone) return;
    applySession(null);
    setMatches(null);
    setActiveEvent(null);
  }, [selectedGone, applySession]);

  const takeOffline = useCallback(() => {
    applySession(null);
    setMatches(null);
    showDialog('Taken offline', TAKEN_OFFLINE_MESSAGE, undefined, { icon: ShieldAlert, tone: 'warning' });
  }, [applySession]);

  // The server ended this member's live session before active_until:
  // cancelled event, admin took the member offline, or consent withdrawn.
  const handleSessionEnded = useCallback(
    async (eventId: string, error: ApiError) => {
      const wasActive = Boolean(sessionRef.current && new Date(sessionRef.current.active_until).getTime() > Date.now());
      applySession(null);
      if (error.code === 'EVENT_NOT_FOUND') {
        markGone(eventId);
        return;
      }
      if (OFFLINE_CODES.includes(error.code)) {
        takeOffline();
        return;
      }
      if (!wasActive) return; // simply expired
      try {
        const profile = await coreApi.getMyProfile();
        if (profile.profile_status !== 'ACTIVE') {
          takeOffline();
          return;
        }
      } catch (e) {
        if (e instanceof ApiError && OFFLINE_CODES.includes(e.code)) {
          takeOffline();
          return;
        }
      }
      refreshEvents(); // a cancelled event shows up as gone from the list
    },
    [applySession, markGone, takeOffline, refreshEvents]
  );

  // Presence heartbeat while live. 403 LIVE_MODE_NOT_ACTIVE means the
  // server ended the session (expired, consent withdrawn): stop.
  useEffect(() => {
    if (!session) return;
    const eventId = session.event_id;
    const beat = async () => {
      try {
        await coreApi.recordPresence(eventId, {
          coarse_cell: PRESENCE_DEFAULT_CELL,
          observed_at: new Date().toISOString(),
          source: 'CHECK_IN',
        });
      } catch (e) {
        logApiError('Presence', e);
        if (
          e instanceof ApiError &&
          ['LIVE_MODE_NOT_ACTIVE', 'EVENT_NOT_FOUND', ...OFFLINE_CODES].includes(e.code) &&
          sessionRef.current?.session_id === session.session_id
        ) {
          handleSessionEnded(eventId, e);
        }
      }
    };
    beat();
    const timer = setInterval(beat, PRESENCE_INTERVAL_MS);
    return () => clearInterval(timer);
    // Restart only when the session itself changes, not on every extend.
  }, [session?.session_id, session?.event_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const goLive = useCallback(async (): Promise<GoLiveBlocker | null> => {
    if (!activeEvent) return 'EVENT_NOT_FOUND';
    if (eventBusy.current || eventStopping.current || savingPrivacy.current) throw new ApiError(0, REQUEST_CANCELLED, 'Busy');
    eventBusy.current = true;
    statusRevision.current++;
    try {
      const minutes = liveMinutes(liveDuration ?? LIVE_MODE_DURATION_MINUTES);
      // Prepare a distinct event WANT before creating any visible session.
      await findMatches({ contextId: activeEvent.eventId, expiresAt: activeEvent.endsAt,
        wantText: eventWant(activeEvent.eventId), offerText: primaryOffer, keepUnchanged: true, prepareOnly: true });
      if (getMemberId() !== memberId || eventStopping.current || savingPrivacy.current ||
          eventRef.current?.eventId !== activeEvent.eventId) throw new ApiError(0, REQUEST_CANCELLED, 'Session changed');
      const started = await coreApi.startLiveMode(activeEvent.eventId, { duration_minutes: minutes });
      if (getMemberId() !== memberId || savingPrivacy.current) throw new ApiError(0, REQUEST_CANCELLED, 'Session changed');
      startedAt.current = { id: started.session_id, at: Date.now() };
      setEventPublished({ id: started.session_id, want: eventWant(activeEvent.eventId) });
      applySession(started);
      completeTip('wentLive');
      void pushOnGoLive(memberId);
      return null;
    } catch (e) {
      logApiError('Start Live Mode', e);
      const blocker = e instanceof ApiError ? BLOCKERS[e.code] : undefined;
      if (blocker === 'CONSENT_REQUIRED') delete decisions.current.LIVE_MODE;
      if (blocker === 'EVENT_NOT_FOUND') markGone(activeEvent.eventId);
      if (blocker === 'TAKEN_OFFLINE') applySession(null);
      if (blocker) return blocker;
      throw e;
    } finally {
      eventBusy.current = false;
      void refreshStatus();
    }
  }, [memberId, activeEvent, applySession, markGone, completeTip, liveDuration, refreshStatus, eventWant, primaryOffer]);

  const checkConsent = useCallback(async (purpose: ConsentPurpose): Promise<ConsentStatus> => {
    if (decisions.current[purpose] === 'GRANTED') return 'GRANTED';
    try {
      const policy = await coreApi.getActiveConsentPolicy(purpose);
      decisions.current[purpose] = policy.current_decision;
      return policy.current_decision === 'GRANTED' ? 'GRANTED' : 'ASK';
    } catch (e) {
      logApiError(`${purpose} consent policy`, e);
      return e instanceof ApiError && e.code === 'CONSENT_POLICY_NOT_ACTIVE' ? 'NO_POLICY' : 'UNKNOWN';
    }
  }, []);

  const recordConsentDecision = useCallback(
    async (purpose: ConsentPurpose, decision: Exclude<ConsentDecision, 'WITHDRAWN'>, screen?: string) => {
      try {
        // The server owns the policy version; never hard-code it. The
        // wording is the app's (Core stores only its content hash).
        const policy = await coreApi.getActiveConsentPolicy(purpose);
        await coreApi.recordConsent({
          purpose_code: purpose,
          policy_version: policy.version,
          decision,
          capture_channel: 'MOBILE',
          evidence: { screen: screen ?? (purpose === 'LIVE_MODE' ? 'go_live_consent' : 'go_live_matching_consent') },
        });
        decisions.current[purpose] = decision;
      } catch (e) {
        logApiError(`${purpose} consent`, e);
        throw e;
      }
    },
    []
  );

  const stopLive = useCallback(async () => {
    if (eventStopping.current) throw new ApiError(0, REQUEST_CANCELLED, 'Already stopping');
    statusRevision.current++;
    eventStopping.current = true;
    const pending = eventSearch.current;
    pending?.controller.abort();
    const current = sessionRef.current;
    if (!current) { eventStopping.current = false; return; }
    try {
      const idempotencyKey = newIdempotencyKey();
      await withRetries(timeoutMs => {
        if (getMemberId() !== memberId) throw new ApiError(0, REQUEST_CANCELLED, 'Session changed');
        return coreApi.stopLiveMode(current.event_id, current.session_id, {
          timeoutMs, idempotencyKey, headers: current.e_tag ? { 'If-Match': current.e_tag } : undefined,
        });
      }, [9000, 12000], 2000);
    } catch (e) {
      // Already stopped/expired, or the event was removed: that's success.
      if (!(e instanceof ApiError && (e.code === 'LIVE_MODE_NOT_ACTIVE' || e.code === 'EVENT_NOT_FOUND'))) {
        try {
          if (getMemberId() !== memberId) return;
          const status = await coreApi.liveStatus();
          if (getMemberId() !== memberId) return;
          const same = status.sessions.find(s => s.session_id === current.session_id);
          if (same && same.e_tag && same.e_tag !== current.e_tag) {
            await coreApi.stopLiveMode(current.event_id, same.session_id, {
              idempotencyKey: newIdempotencyKey(), timeoutMs: 12000, headers: { 'If-Match': same.e_tag },
            });
          } else if (same) throw e;
          else applyStatus(status);
        } finally {
          eventStopping.current = false;
          void refreshStatus();
        }
      }
    }
    if (sessionRef.current?.session_id === current.session_id) applySession(null);
    eventStopping.current = false;
    void refreshStatus();
  }, [memberId, applyStatus, applySession, refreshStatus]);

  const extension = useRef<{ action: string; key: string } | null>(null);
  const extendLive = useCallback(
    async (minutes: number) => {
      const current = sessionRef.current;
      if (!current) return 'ENDED' as const;
      if (eventBusy.current || eventStopping.current || savingPrivacy.current) throw new ApiError(0, REQUEST_CANCELLED, 'Busy');
      eventBusy.current = true;
      statusRevision.current++;
      try {
        const action = [current.session_id, current.active_until, current.e_tag, minutes].join(':');
        if (extension.current?.action !== action) extension.current = { action, key: newIdempotencyKey() };
        const next = await coreApi.extendLiveMode(current.event_id, minutes, current.session_id,
          { idempotencyKey: extension.current.key, timeoutMs: 12000,
            headers: current.e_tag ? { 'If-Match': current.e_tag } : undefined });
        extension.current = null;
        if (eventStopping.current || sessionRef.current?.session_id !== current.session_id) return 'ENDED' as const;
        const moved = new Date(next.active_until).getTime() > new Date(current.active_until).getTime();
        applySession(next);
        return moved ? ('EXTENDED' as const) : ('AT_EVENT_END' as const);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'LIVE_MODE_NOT_ACTIVE') {
          applySession(null);
          return 'ENDED' as const;
        }
        logApiError('Extend Live Mode', e);
        throw e;
      } finally {
        eventBusy.current = false;
        void refreshStatus();
      }
    },
    [applySession, refreshStatus]
  );

  const runMatching = useCallback(async (next?: { intentText?: string; minMatch?: number; timeoutMs?: number }) => {
    if (eventStopping.current) throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
    if (!activeEvent) return [];
    if (decisions.current.MATCHING === 'DENIED') throw new MatchingError('CONSENT_DENIED');
    const controller = new AbortController();
    eventSearch.current?.controller.abort();
    const current = sessionRef.current;
    const done = findMatches({
      contextId: activeEvent.eventId, expiresAt: activeEvent.endsAt,
      wantText: next?.intentText ?? eventWant(activeEvent.eventId), offerText: primaryOffer, keepUnchanged: true, minMatchPercent: next?.minMatch ?? filters.minMatch,
      signal: controller.signal, timeoutMs: next?.timeoutMs,
    });
    eventSearch.current = { controller, done };
    try {
      const found = await done;
      if (controller.signal.aborted) throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
      if (current && current.event_id === activeEvent.eventId && sessionRef.current?.session_id === current.session_id) {
        setEventPublished({ id: current.session_id, want: next?.intentText ?? eventWant(activeEvent.eventId) });
      }
      setMatches(found);
      return found;
    } catch (e) {
      if (!(e instanceof ApiError && e.code === REQUEST_CANCELLED)) logApiError('Matching', e);
      throw e;
    } finally {
      if (eventSearch.current?.controller === controller) eventSearch.current = null;
    }
  }, [activeEvent, eventWant, primaryOffer, filters.minMatch]);

  const runGeneralMatching = useCallback(async () => {
    if (generalStopping.current) throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
    if (decisions.current.MATCHING === 'DENIED') throw new MatchingError('CONSENT_DENIED');
    const revision = ++generalRevision.current;
    const previous = generalSearch.current;
    previous?.controller.abort();
    await previous?.done.catch(() => undefined);
    if (generalStopping.current || revision !== generalRevision.current)
      throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
    const controller = new AbortController();
    const status = await coreApi.liveStatus();
    if (getMemberId() !== memberId || generalStopping.current || revision !== generalRevision.current || status.paused)
      throw new ApiError(409, 'SHARING_CHANGED', 'Check your visibility settings');
    const until = status.general_until ? new Date(status.general_until) : new Date(Date.parse(status.server_time) + generalDurationMs);
    if (generalUntil && (!status.general_until || status.general_share_id !== displayedShareId)) {
      applyStatus(status);
      throw new ApiError(409, 'SHARING_CHANGED', 'Sharing changed. Review the current session.');
    }
    const shareId = status.general_share_id ?? newIdempotencyKey();
    const done = findMatches({
      onPublished: published => {
        if (revision !== generalRevision.current || getMemberId() !== memberId || controller.signal.aborted) return;
        checkSharingTarget(shareId, published);
        if (!published.general_until) throw new ApiError(409, 'SHARING_CHANGED', 'Sharing ended.');
        // Discard any read that started before the publish acknowledgement.
        statusRevision.current++;
        setGeneralPublished({ id: shareId, want: intentText });
        setDisplayedShareId(shareId);
        setGeneralUntil(new Date(published.general_until));
        if (!status.general_until) void pushOnGoLive(memberId);
      },
      shareId, sharingVersion: status.e_tag,
      contextId: GENERAL_CONTEXT, expiresAt: until.toISOString(), wantText: intentText, offerText: primaryOffer,
      keepUnchanged: true, signal: controller.signal,
    });
    generalSearch.current = { shareId, controller, done };
    try {
      const found = await done;
      if (controller.signal.aborted) throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
      setGeneralMatches(found);
      return found;
    } catch (e) {
      if (!(e instanceof ApiError && e.code === REQUEST_CANCELLED)) logApiError('General matching', e);
      throw e;
    } finally {
      if (generalSearch.current?.controller === controller) {
        generalSearch.current = null;
        void refreshStatus();
      }
    }
  }, [memberId, intentText, primaryOffer, generalUntil, displayedShareId, generalDurationMs, refreshStatus, applyStatus]);

  const stopGeneral = useCallback(async () => {
    if (generalStopping.current) throw new ApiError(0, REQUEST_CANCELLED, 'Already stopping');
    statusRevision.current++;
    generalStopping.current = true;
    generalRevision.current++;
    const target = displayedShareId ?? generalSearch.current?.shareId;
    const pending = generalSearch.current;
    pending?.controller.abort();
    try {
      // A versioned stop fences in-flight writes without waiting for a slow search.
      const cached = statusRef.current;
      const latest = !pending && cached?.general_until && cached.general_share_id === target
        ? cached : await coreApi.liveStatus();
      if (getMemberId() !== memberId) throw new ApiError(0, REQUEST_CANCELLED, 'Session changed');
      checkSharingTarget(target, latest);
      try {
        await stopGeneralSharing(latest.e_tag);
      } catch (e) {
        if (getMemberId() !== memberId || !(e instanceof ApiError) ||
            !(e.code === 'SHARING_CHANGED' || e.status === 412 || e.status === 0 || e.status >= 500)) throw e;
        // A lost response may mean stop already committed. A new grant must never be stopped by this retry.
        const confirmed = await coreApi.liveStatus();
        if (getMemberId() !== memberId) return;
        if (confirmed.general_until) {
          checkSharingTarget(target, confirmed);
          if (confirmed.e_tag === latest.e_tag) throw e;
          await stopGeneralSharing(confirmed.e_tag);
        } else if (confirmed.e_tag === latest.e_tag && pending) {
          // The pending publication has not yet been fenced.
          throw e;
        }
      }
      if (getMemberId() !== memberId) return;
      setDisplayedShareId(undefined);
      setGeneralPublished(undefined);
      setGeneralUntil(null);
      setIntentText('');
      setGeneralMatches(null);
    } catch (e) {
      logApiError('Stop sharing', e);
      throw e;
    } finally {
      generalStopping.current = false;
      void refreshStatus();
    }
  }, [memberId, displayedShareId, refreshStatus]);

  const refreshGeneral = useCallback(async () => {
    const revision = generalRevision.current;
    try {
      const goals = await coreApi.primaryIntent();
      if (revision !== generalRevision.current || generalStopping.current || getMemberId() !== memberId) return;
      if (goals.status === 'READY') applyGoals(goals.offer_text ?? '', goals.want_text ?? '');
      else if (goals.status === 'MISSING') applyGoals('', '');
      // Only Core can confirm that the member is sharing.
    } catch (e) {
      logApiError('General sharing', e);
    }
  }, [memberId, applyGoals]);

  // The saved intent (e.g. from the sign-up chat) comes from the server, so
  // it's there on any phone and after a restart.
  useEffect(() => {
    if (memberId) refreshGeneral();
  }, [memberId, refreshGeneral]);

  const value = useMemo(
    () => ({
      updateVisibility, refreshStatus, visibilityConfirmed,
      activeEvent,
      setActiveEvent,
      isLive,
      activeUntil: isLive ? activeUntil : null,
      clockOffset: serverOffset.current,
      eventWindow: session ? {
        id: session.session_id, eventId: session.event_id, until: Date.parse(session.active_until),
        eventEnd: latest?.event_id === session.event_id ? Date.parse(latest.ends_at) : undefined,
        want: eventPublished?.id === session.session_id ? eventPublished.want : undefined,
      } : null,
      generalWindow: generalUntil && displayedShareId ? {
        id: displayedShareId, until: generalUntil.getTime(),
        want: generalPublished?.id === displayedShareId ? generalPublished.want : undefined,
      } : null,
      goLive,
      checkConsent,
      recordConsentDecision,
      stopLive,
      extendLive,
      intentText,
      setIntentText, primaryOffer, primaryWant, applyGoals, eventWant, setEventWant,
      matches,
      runMatching,
      generalMatches,
      generalUntil,
      generalDurationMs,
      setGeneralDurationMs,
      runGeneralMatching,
      stopGeneral,
      refreshGeneral,
      passedIds,
      pass: (id: string) => setPassedIds((current) => (current.includes(id) ? current : [...current, id])),
      committedIds,
      lastEnded,
      clearEnded: () => setLastEnded(null),
      markCommitted: (id: string) => setCommittedIds((current) => (current.includes(id) ? current : [...current, id])),
      canEditIntent: !(isLive && session && intentEditSession === session.session_id),
      markIntentEdited: () => {
        if (isLive && session) setIntentEditSession(session.session_id);
      },
      filters,
      setFilters,
    }),
    // activeUntil is derived from session; listing session keeps it stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [updateVisibility, refreshStatus, visibilityConfirmed, eventPublished, generalPublished, displayedShareId, latest, activeEvent, isLive, session, goLive, checkConsent, recordConsentDecision, stopLive, extendLive, intentText, primaryOffer, primaryWant, applyGoals, eventWant, setEventWant, matches, runMatching, generalMatches, generalUntil, generalDurationMs, runGeneralMatching, stopGeneral, refreshGeneral, filters, setFilters, intentEditSession, passedIds, committedIds, lastEnded]
  );

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive() {
  const ctx = useContext(LiveContext);
  if (!ctx) throw new Error('useLive must be used within LiveProvider');
  return ctx;
}
