import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError, newIdempotencyKey } from '../api/client';
import { coreApi } from '../api/core';
import { nlpApi } from '../api/nlp';
import {
  readBleCard,
  requestNotificationPermission,
  sendBleMessage,
  setBleCard,
  showLocalNotification,
} from '../bluetooth/bleDiscovery';
import type { BleDiscoveryState } from '../bluetooth/types';
import { useBluetoothDiscovery } from '../bluetooth/useBluetoothDiscovery';
import { loadKeyPair } from '../chat/crypto';
import { pastelFor } from '../components/GoLiveRadar';
import { buildCard, parseCard, parseMessage } from '../nearby/card';
import { cleanIntentText, profileOfferText } from '../utils/intentText';
import { estimateScore } from '../nearby/score';
import { EMPTY_NEARBY, loadNearby, NearbySaved, saveNearby } from '../nearby/store';
import { canExchangeNearby, deliverIfAuthorized, reconcileIncoming } from '../nearby/types';
import type { NearbyCard, NearbyMessage, NearbyPerson, NearbyRequest } from '../nearby/types';
import { useAuth } from './AuthContext';
import { usePrefs } from './PrefsContext';
import { useLive } from './LiveContext';

// Nearby: Go Live without an event. While the member is available, phones
// close by find each other over Bluetooth, swap cards (role and intent, never
// the name) and can send each other Commits while privacy settings are reachable.
// Commits made over Bluetooth are kept on the phone and saved to Ol-ga as
// plain connection requests once there's a connection; an accept there
// connects the two and reveals names, as an accepted Commit does.

// Go Live at an event, or everywhere: members anywhere and, over Bluetooth,
// people close by.
export type GoLiveMode = 'event' | 'anywhere';

export type NearbyInRange = { token: string; card: NearbyCard; lastSeenAt: number };

export type AvailableResult = 'OK' | 'NEED_INTENT' | 'NEED_CONSENT' | 'PRIVACY_UNAVAILABLE';

type NearbyState = {
  // Go Live shows this event's room or Everywhere; null lets the screen decide.
  mode: GoLiveMode | null;
  setMode: (mode: GoLiveMode) => void;
  available: boolean;
  nearbyDeadline: number;
  setAvailable: (on: boolean) => Promise<AvailableResult>;
  grantConsent: () => void;
  ble: BleDiscoveryState;
  // Available Ol-ga members close by, best fit first (passed ones left out).
  people: NearbyPerson[];
  myCard: NearbyCard | null;
  requests: NearbyRequest[];
  sendCommit: (memberId: string) => Promise<NearbyRequest | null>;
  // Accept or decline a Commit from someone nearby. A decline is never sent to them.
  respond: (requestId: string, accept: boolean) => void;
  passedIds: string[];
  pass: (memberId: string) => void;
  // The latest Commit from someone nearby, for the in-app banner.
  banner: NearbyRequest | null;
  dismissBanner: () => void;
  // Ol-ga answered the last sync (null: not tried yet).
  online: boolean | null;
  // Every Ol-ga member in range right now (passed ones too), by member ID.
  inRange: Record<string, NearbyInRange>;
  // Writes to that member's phone if it's in range. false: not in range or failed.
  sendPayload: (memberId: string, payload: string) => Promise<boolean>;
  // Messages from other phones that aren't Nearby's own (chat). Returns unsubscribe.
  addPayloadListener: (listener: (payload: string) => void) => () => void;
  // Dev only (the debug panel): forget consent, Commits and passes on this phone.
  resetForTesting: () => void;
};

const NearbyContext = createContext<NearbyState | undefined>(undefined);

const TICK_MS = 4000; // deliver pending messages to phones in range
const SYNC_MS = 30000; // save to Ol-ga while there's a connection
const CARD_RETRY_MS = 10000; // after a failed card read
const CARD_REFRESH_MS = 60000; // re-read cards, in case they changed their intent
const REQUEST_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000; // as Ol-ga's plain requests

const isNetworkError = (e: unknown) => !(e instanceof ApiError && e.status > 0);

function notifyIncoming(request: NearbyRequest) {
  const { peer } = request;
  showLocalNotification(
    `nearby-in-${request.id}`,
    'Someone nearby wants to meet',
    `${peer.h}\nLooking for: ${peer.w}`,
    peer.i,
    pastelFor(peer.m)
  );
}

function notifyAccepted(request: NearbyRequest) {
  const { peer } = request;
  showLocalNotification(
    `nearby-ok-${request.id}`,
    `${request.peerName || peer.h} accepted your Commit`,
    `You're connected. Say hello while you're both nearby.`,
    peer.i,
    pastelFor(peer.m)
  );
}

export function NearbyProvider({ children }: { children: React.ReactNode }) {
  const { memberId, name } = useAuth();
  const [nearbyUntil, setNearbyUntil] = useState(0);
  const { intentText, primaryOffer, visibilityConfirmed, generalDurationMs, generalUntil, setIntentText } = useLive();
  const { prefs: { privacy } } = usePrefs();
  const [saved, setSaved] = useState<NearbySaved>(EMPTY_NEARBY);
  const savedRef = useRef(saved);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<GoLiveMode | null>(null);
  const [cards, setCards] = useState<Record<string, NearbyCard>>({});
  const [realScores, setRealScores] = useState<Record<string, number>>({});
  const [online, setOnline] = useState<boolean | null>(null);
  const [privacyMemberId, setPrivacyMemberId] = useState<string | null>(null);
  const maySync = useRef(false);
  maySync.current = visibilityConfirmed && !privacy.paused;
  const availabilityRevision = useRef(0);
  const currentMemberId = useRef(memberId);
  currentMemberId.current = memberId;
  const [banner, setBanner] = useState<NearbyRequest | null>(null);


  const update = useCallback(
    (change: (current: NearbySaved) => NearbySaved) => {
      if (currentMemberId.current !== memberId) return;
      const next = change(savedRef.current);
      savedRef.current = next;
      setSaved(next);
      if (memberId) saveNearby(memberId, next);
    },
    [memberId]
  );

  const patchRequest = useCallback(
    (id: string, change: (r: NearbyRequest) => NearbyRequest) =>
      update((s) => ({ ...s, requests: s.requests.map((r) => (r.id === id ? change(r) : r)) })),
    [update]
  );

  // Restore queued decisions on restart. Discovery still requires privacy confirmation.
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setCards({});
    setRealScores({});
    setBanner(null);
    setPrivacyMemberId(null);
    savedRef.current = EMPTY_NEARBY;
    setSaved(EMPTY_NEARBY);
    if (!memberId) return;
    loadNearby(memberId).then((s) => {
      if (cancelled) return;
      // Never resume broadcasting or reuse a previous session's text on sign-in.
      const inactive = { ...s, intent: '', available: false };
      savedRef.current = inactive;
      setSaved(inactive);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [memberId]);

  // The profile behind the card, refreshed whenever Ol-ga can be reached.
  const refreshProfile = useCallback(async () => {
    try {
      const p = await coreApi.getMyProfile();
      update((s) => ({
        ...s,
        headline: p.headline ?? '',
        roleCategory: p.role_category,
        offer: profileOfferText(p.headline, p.professional_summary) ?? '',
        name: p.display_name ?? s.name,
      }));
    } catch {
      // offline: keep the saved copy
    }
  }, [update]);

  useEffect(() => {
    if (loaded) refreshProfile();
  }, [loaded, refreshProfile]);

  // Public chat key on the card, so connected members can chat over Bluetooth.
  const [chatKey, setChatKey] = useState<string | undefined>();
  useEffect(() => {
    setChatKey(undefined);
    if (!memberId) return;
    let cancelled = false;
    loadKeyPair(memberId)
      .then((pair) => !cancelled && setChatKey(pair.publicKey))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [memberId]);

  const want = cleanIntentText(intentText) ?? '';
  const myCard = useMemo(
    () => (memberId && want ? buildCard(memberId, saved.headline, saved.roleCategory, want, cleanIntentText(primaryOffer) ?? '', chatKey) : null),
    [memberId, want, saved.headline, saved.roleCategory, primaryOffer, chatKey]
  );
  const myName = saved.name || name || '';

  useEffect(() => {
    if (myCard) setBleCard(JSON.stringify(myCard));
  }, [myCard]);

  // ---- Bluetooth ----

  const handleMessage = useRef<(payload: string) => void>(() => {});
  const onMessage = useCallback((payload: string) => handleMessage.current(payload), []);
  const privacyReachable = memberId != null && privacyMemberId === memberId;
  const endAt = Math.min(nearbyUntil, generalUntil?.getTime() ?? Infinity);
  useEffect(() => {
    if (!saved.available || !endAt) return;
    const stopIfDue = () => {
      if (Date.now() < endAt) return;
      setNearbyUntil(0);
      setIntentText('');
      update(s => ({ ...s, available: false }));
    };
    const timer = setTimeout(stopIfDue, Math.max(0, endAt - Date.now()));
    const listener = AppState.addEventListener('change', state => { if (state === 'active') stopIfDue(); });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [endAt, saved.available, update, setIntentText]);
  const enabled = loaded && saved.available && Date.now() < endAt && privacyReachable && visibilityConfirmed && !privacy.paused && myCard !== null;
  useEffect(() => {
    if (loaded && privacy.paused && saved.available) update(s => ({ ...s, available: false }));
  }, [loaded, privacy.paused, saved.available, update]);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const ble = useBluetoothDiscovery(enabled, onMessage);

  // Read the card of every Ol-ga phone in range (one connection at a time natively).
  const reading = useRef(new Set<string>());
  const readAt = useRef(new Map<string, number>());
  const failedAt = useRef(new Map<string, number>());
  useEffect(() => {
    if (!enabled) {
      setCards({});
      readAt.current.clear();
      failedAt.current.clear();
      return;
    }
    const now = Date.now();
    for (const device of ble.devices) {
      const token = device.discoveryId;
      if (reading.current.has(token)) continue;
      if (now - (failedAt.current.get(token) ?? 0) < CARD_RETRY_MS) continue;
      if (now - (readAt.current.get(token) ?? 0) < CARD_REFRESH_MS) continue;
      reading.current.add(token);
      readBleCard(token)
        .then((text) => {
          const card = parseCard(text);
          if (!card) throw new Error('Not an Ol-ga card');
          readAt.current.set(token, Date.now());
          setCards((current) => ({ ...current, [token]: card }));
        })
        .catch(() => failedAt.current.set(token, Date.now()))
        .finally(() => reading.current.delete(token));
    }
  }, [enabled, ble.devices]);

  const scoreKey = (them: NearbyCard) => `${them.m}\n${them.w}\n${myCard?.w ?? ''}`;

  const people = useMemo<NearbyPerson[]>(() => {
    if (!myCard) return [];
    const byMember = new Map<string, NearbyPerson>();
    for (const device of ble.devices) {
      const card = cards[device.discoveryId];
      if (!card || card.m === memberId) continue;
      const real = realScores[scoreKey(card)];
      const person: NearbyPerson = {
        token: device.discoveryId,
        card,
        rssi: device.rssi,
        lastSeenAt: device.lastSeenAt,
        score: real ?? estimateScore(myCard, card),
        scoreSource: real != null ? 'ol-ga' : 'estimate',
      };
      const known = byMember.get(card.m);
      if (!known || person.lastSeenAt > known.lastSeenAt) byMember.set(card.m, person);
    }
    return [...byMember.values()].filter((p) => !saved.passedIds.includes(p.card.m)).sort((a, b) => b.score - a.score);
    // scoreKey only reads myCard, listed already.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myCard, ble.devices, cards, realScores, memberId, saved.passedIds]);

  // Ol-ga's own score, whenever it can be reached (it's slow from cold: in the background).
  const scoring = useRef(new Set<string>());
  useEffect(() => {
    if (!myCard?.o || online === false) return;
    for (const person of people) {
      if (!person.card.o) continue;
      const key = scoreKey(person.card);
      if (realScores[key] != null || scoring.current.has(key)) continue;
      scoring.current.add(key);
      nlpApi
        .scorePair({
          requester_offer: myCard.o,
          requester_want: myCard.w,
          candidate_offer: person.card.o,
          candidate_want: person.card.w,
        })
        .then((r) => setRealScores((current) => ({ ...current, [key]: r.reciprocal })))
        .catch(() => {})
        .finally(() => scoring.current.delete(key));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, myCard, online]);

  // ---- messages between phones ----

  const payloadListeners = useRef(new Set<(payload: string) => void>());
  const addPayloadListener = useCallback((listener: (payload: string) => void) => {
    payloadListeners.current.add(listener);
    return () => {
      payloadListeners.current.delete(listener);
    };
  }, []);

  const syncNow = useRef<() => void>(() => {});
  handleMessage.current = (payload: string) => {
    const message = parseMessage(payload);
    if (!message) {
      payloadListeners.current.forEach((listener) => listener(payload));
      return;
    }
    if (!memberId) return;
    const known = savedRef.current.requests.find((r) => r.id === message.id);
    if (message.t === 'commit') {
      if (!enabled || known || message.from.m === memberId) return;
      const request: NearbyRequest = {
        id: message.id,
        direction: 'in',
        peer: message.from,
        createdAt: Date.now(),
        status: 'pending',
        delivered: false,
        sync: {},
      };
      update((s) => ({ ...s, requests: [request, ...s.requests] }));
      notifyIncoming(request);
      setBanner(request);
      return;
    }
    if (!enabledRef.current || !maySync.current || !known || known.peer.m !== message.from || !canExchangeNearby(known)) return;
    if (message.t === 'accept' && known.direction === 'out' && known.status === 'pending') {
      // Bluetooth can prompt a refresh but cannot prove an active connection.
      syncNow.current();
    } else if (message.t === 'name' && known.direction === 'in') {
      patchRequest(known.id, (r) => ({ ...r, peerName: message.name, nameShared: true }));
    }
  };

  // What still has to reach the other phone, and the message that carries it.
  const outgoingMessage = useCallback(
    (r: NearbyRequest): Exclude<NearbyMessage, { t: 'decline' }> | null => {
      if (!myCard || !memberId || !canExchangeNearby(r)) return null;
      if (r.direction === 'out' && r.status === 'pending' && !r.delivered) return { v: 1, t: 'commit', id: r.id, from: myCard };
      if (r.direction === 'in' && r.status === 'accepted' && !r.delivered)
        return { v: 1, t: 'accept', id: r.id, from: memberId, ...(myName ? { name: myName } : {}) };
      if (r.direction === 'out' && r.status === 'accepted' && !r.nameShared && myName) return { v: 1, t: 'name', id: r.id, from: memberId, name: myName };
      return null;
    },
    [myCard, memberId, myName]
  );

  const peopleRef = useRef(people);
  peopleRef.current = people;

  const inRange = useMemo(() => {
    const byMember: Record<string, NearbyInRange> = {};
    for (const device of ble.devices) {
      const card = cards[device.discoveryId];
      if (!card || card.m === memberId) continue;
      const known = byMember[card.m];
      if (!known || device.lastSeenAt > known.lastSeenAt) byMember[card.m] = { token: device.discoveryId, card, lastSeenAt: device.lastSeenAt };
    }
    return byMember;
  }, [ble.devices, cards, memberId]);
  const inRangeRef = useRef(inRange);
  inRangeRef.current = inRange;

  const sendPayload = useCallback(async (peerId: string, payload: string) => {
    const peer = inRangeRef.current[peerId];
    if (!peer) return false;
    try {
      await sendBleMessage(peer.token, payload);
      return true;
    } catch {
      return false;
    }
  }, []);
  const lastDenied = useRef(new WeakMap<NearbyRequest, number>());
  const currentOutgoing = useRef(outgoingMessage);
  currentOutgoing.current = outgoingMessage;
  const delivering = useRef(false);
  const deliver = useCallback(async () => {
    if (!enabledRef.current || delivering.current) return;
    delivering.current = true;
    try {
      const fresh = Date.now() - REQUEST_LIFETIME_MS;
      for (const { id } of savedRef.current.requests) {
        if (!enabledRef.current || !maySync.current || currentMemberId.current !== memberId) break;
        // An earlier Bluetooth write may have yielded while sync rejected this request.
        const r = savedRef.current.requests.find(item => item.id === id);
        if (!r || r.createdAt < fresh) continue;
        const message = outgoingMessage(r);
        const person = message && peopleRef.current.find((p) => p.card.m === r.peer.m);
        const requestId = r.sync.serverRequestId;
        if (!message || !person || !requestId || (lastDenied.current.get(r) ?? 0) > Date.now()) continue;
        const revision = availabilityRevision.current;
        try {
          const delivered = await deliverIfAuthorized(
            () => coreApi.checkNearbyDelivery(requestId, r.id, r.peer.m, message.t),
            () => enabledRef.current && maySync.current && currentMemberId.current === memberId &&
              currentOutgoing.current === outgoingMessage && availabilityRevision.current === revision &&
              savedRef.current.requests.find(item => item.id === id) === r &&
              Date.now() - r.createdAt < REQUEST_LIFETIME_MS &&
              peopleRef.current.some(p => p.card.m === r.peer.m && p.token === person.token),
            () => sendBleMessage(person.token, JSON.stringify(message))
          );
          if (!delivered) {
            lastDenied.current.set(r, Date.now() + SYNC_MS);
            continue;
          }
          patchRequest(r.id, (x) => (message.t === 'name' ? { ...x, nameShared: true } : { ...x, delivered: true }));
        } catch {
          // Offline, old API or busy device. Never fall back to an unchecked send.
          lastDenied.current.set(r, Date.now() + SYNC_MS);
        }
      }
    } finally {
      delivering.current = false;
    }
  }, [memberId, outgoingMessage, patchRequest]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(deliver, TICK_MS);
    return () => clearInterval(timer);
  }, [enabled, deliver]);

  // Deliver straight away when someone we owe a message to comes into range.
  useEffect(() => {
    if (enabled && people.length) deliver();
  }, [enabled, people.length, deliver]);

  // ---- saving to Ol-ga ----

  const changeScan = useRef<{ member: string; cursor?: string; ids: Map<string, string> } | null>(null);
  const syncing = useRef(false);
  const checkPrivacyReachability = useCallback(async (requireIntent = true) => {
    if (!memberId) return false;
    try {
      const [status, goals] = await Promise.all([coreApi.liveStatus(), requireIntent ? coreApi.primaryIntent() : null]);
      if (status.paused || (requireIntent && goals?.status !== 'READY')) {
        if (currentMemberId.current === memberId) setPrivacyMemberId(null);
        return false;
      }
      if (currentMemberId.current !== memberId) return false;
      if (requireIntent) setPrivacyMemberId(memberId);
      return true;
    } catch {
      if (currentMemberId.current === memberId) setPrivacyMemberId(null);
      return false;
    }
  }, [memberId]);

  const refreshDecisions = useCallback(async (ids: string[]) => {
    for (let offset = 0; offset < ids.length; offset += 40) {
      if (!maySync.current || currentMemberId.current !== memberId) return;
      const batch = ids.slice(offset, offset + 40);
      const answers = await coreApi.nearbyDecisions(batch);
      if (!maySync.current || currentMemberId.current !== memberId) return;
      const states = new Map(answers.map(answer => [answer.request_id, answer]));
      const resolved = new Set<string>();
      const requests: NearbyRequest[] = [];
      for (const row of savedRef.current.requests) {
        const id = row.sync.serverRequestId;
        const next = reconcileIncoming(row, id && batch.includes(id) ? states.get(id) : undefined);
        if (next !== row) resolved.add(row.id);
        if (next) requests.push(next);
      }
      if (resolved.size) {
        update(s => ({ ...s, requests }));
        setBanner(b => b && resolved.has(b.id) ? null : b);
      }
    }
  }, [memberId, update]);

  const sync = useCallback(async () => {
    if (syncing.current || !memberId) return;
    syncing.current = true;
    let reached = false;
    const note = (ok: boolean) => {
      reached = reached || ok;
    };
    try {
      // Expire unsynced answers as well as cards, including after a long offline restart.
      const cutoff = Date.now() - REQUEST_LIFETIME_MS;
      const retain = (r: NearbyRequest) => r.createdAt > cutoff || (r.sync.done && r.sync.outcome === 'connected');
      if (savedRef.current.requests.some(r => !retain(r))) {
        update(s => ({ ...s, requests: s.requests.filter(retain) }));
        setBanner(b => b && retain(b) ? b : null);
      }
      if (!savedRef.current.available && !savedRef.current.requests.some(r => !r.sync.done && Date.now() - r.createdAt < REQUEST_LIFETIME_MS)) {
        reached = visibilityConfirmed;
        return;
      }
      if (!maySync.current) { reached = visibilityConfirmed; return; }
      if (!(await checkPrivacyReachability(savedRef.current.available)) || !maySync.current || currentMemberId.current !== memberId) return;
      note(true);
      const open = savedRef.current.requests.filter(r => !r.sync.done && Date.now() - r.createdAt < REQUEST_LIFETIME_MS);
      if (open.length === 0) return;

      // 1. Commits we sent: Ol-ga gets a plain connection request.
      for (const r of open.filter((x) => x.direction === 'out' && !x.sync.created)) {
        try {
          if (!maySync.current || currentMemberId.current !== memberId) return;
          const saved1 = await coreApi.sendConnectionRequest(
            { recipient_member_id: r.peer.m, nearby_id: r.id, note: 'Met nearby on Ol-ga' },
            { idempotencyKey: r.id }
          );
          note(true);
          patchRequest(r.id, (x) => ({ ...x, sync: { ...x.sync, created: true, serverRequestId: saved1.request_id } }));
        } catch (e) {
          if (isNetworkError(e)) throw e;
          note(true);
          const code = e instanceof ApiError ? e.code : '';
          if (code === 'VISIBILITY_PAUSED') {
            if (currentMemberId.current === memberId) setPrivacyMemberId(null);
            return;
          }
          if (!['CONNECTION_EXISTS', 'CONNECTION_NOT_ALLOWED', 'PROFILE_NOT_FOUND', 'SELF_CONNECTION_INVALID',
            'PENDING_REQUEST_EXISTS', 'INCOMING_REQUEST_EXISTS', 'IDEMPOTENCY_KEY_REUSED', 'NEARBY_ID_INVALID'].includes(code)) continue;
          const outcome = code === 'CONNECTION_EXISTS' ? 'already-connected' :
            code === 'PENDING_REQUEST_EXISTS' || code === 'INCOMING_REQUEST_EXISTS' ? 'existing-request' : 'not-allowed';
          patchRequest(r.id, (x) => ({ ...x, sync: { ...x.sync, created: true, done: true, outcome } }));
        }
      }

      // Pair offline cards with a server request by sender and client ID.
      const inbound = open.filter(r => r.direction === 'in' && !r.sync.decided);
      if (inbound.length) {
        if (changeScan.current?.member !== memberId) changeScan.current = { member: memberId, ids: new Map() };
        const scan = changeScan.current;
        const bySender = scan.ids;
        for (let page = 0; page < 3 && inbound.some(r => !r.sync.serverRequestId); page++) {
          const changes = await coreApi.getChanges(scan.cursor);
          if (!maySync.current || currentMemberId.current !== memberId) return;
          note(true);
          for (const item of changes.items) {
            if (!['REQUEST', 'CONNECTION_REQUEST'].includes(item.resource_type) || !item.payload || item.change_type !== 'UPSERT') continue;
            const sender = item.payload.sender_member_id ?? item.payload.SenderMemberId;
            if (typeof sender !== 'string' || !inbound.some(r => r.peer.m === sender)) continue;
            const id = item.payload.nearby_id ?? item.payload.NearbyId;
            if (typeof id === 'string') bySender.set(sender + ':' + id, item.resource_id);
            else if (!item.payload.event_id && !item.payload.context_id) {
              // Older clients sent no Nearby ID. Never guess between multiple requests.
              const previous = bySender.get(sender);
              bySender.set(sender, previous === undefined || previous === item.resource_id ? item.resource_id : '');
            }
          }
          if (!changes.has_more || !changes.next_cursor) {
            changeScan.current = null;
            break;
          }
          scan.cursor = changes.next_cursor;
        }
        const legacyInbox = !changeScan.current && inbound.some(r => !r.sync.serverRequestId &&
          !bySender.has(r.peer.m + ':' + r.id) && bySender.get(r.peer.m))
          ? await coreApi.getIncomingCommits() : [];
        for (const r of inbound) {
          if (!maySync.current || currentMemberId.current !== memberId) return;
          const legacy = inbound.filter(x => x.peer.m === r.peer.m).length === 1 &&
            legacyInbox.some(c => c.request_id === bySender.get(r.peer.m) && !c.context_id && c.note === 'Met nearby on Ol-ga');
          const requestId = r.sync.serverRequestId ?? bySender.get(r.peer.m + ':' + r.id) ?? (legacy ? bySender.get(r.peer.m) : undefined);
          if (!requestId) continue; // they haven't been online since; next time
          if (!r.sync.serverRequestId) patchRequest(r.id, x => ({ ...x, sync: { ...x.sync, serverRequestId: requestId } }));
        }

        // Recheck paired cards before applying queued answers. A second device
        // may already have decided, and retry receipts can expire while offline.
        const paired = savedRef.current.requests.filter(r => r.direction === 'in' && !r.sync.done &&
          r.sync.serverRequestId && r.createdAt > cutoff);
        await refreshDecisions(paired.map(r => r.sync.serverRequestId!));
        for (const { id } of paired) {
          if (!maySync.current || currentMemberId.current !== memberId) return;
          const r = savedRef.current.requests.find(item => item.id === id);
          if (!r || r.sync.done || r.status === 'pending' || r.direction !== 'in') continue;
          const requestId = r.sync.serverRequestId;
          if (!requestId) continue;
          try {
            if (r.status === 'accepted') {
              const result = await coreApi.acceptCommit(requestId, { idempotencyKey: `${r.id}-answer` });
              patchRequest(r.id, (x) => ({
                ...x,
                peerName: x.peerName || result.display_name,
                sync: { ...x.sync, decided: true, done: true, outcome: 'connected' },
              }));
            } else {
              await coreApi.declineCommit(requestId, { idempotencyKey: `${r.id}-answer` });
              patchRequest(r.id, (x) => ({ ...x, sync: { ...x.sync, decided: true, done: true } }));
            }
          } catch (e) {
            if (isNetworkError(e)) throw e;
            if (!(e instanceof ApiError) || !['COMMIT_EXPIRED', 'COMMIT_NOT_PENDING', 'CONNECTION_REQUEST_NOT_FOUND', 'CONNECTION_REQUEST_NOT_PENDING', 'CONNECTION_EXISTS', 'CONNECTION_NOT_ALLOWED', 'IDEMPOTENCY_KEY_REUSED'].includes(e.code)) continue;
            if (e.code === 'CONNECTION_REQUEST_NOT_PENDING' || e.code === 'CONNECTION_REQUEST_NOT_FOUND') {
              // The decision raced our read. On network failure leave it queued.
              await refreshDecisions([requestId]);
              continue;
            }
            const outcome = e.code === 'CONNECTION_EXISTS' ? 'already-connected' : 'not-allowed';
            patchRequest(r.id, (x) => ({ ...x, sync: { ...x.sync, decided: true, done: true, outcome } }));
          }
        }
      }

      // 3. Commits we sent that were accepted while we were apart.
      if (!maySync.current || currentMemberId.current !== memberId) return;
      const waiting = savedRef.current.requests.filter((x) => x.direction === 'out' && x.sync.created && !x.sync.done);
      if (waiting.length) {
        const connections = await coreApi.getConnectionsFresh();
        if (currentMemberId.current !== memberId) return;
        note(true);
        for (const { id } of waiting) {
          const r = savedRef.current.requests.find(item => item.id === id);
          if (!r || r.sync.done) continue;
          const connection = connections.find((c) => c.member_id === r.peer.m && c.status === 'ACTIVE');
          if (!connection) continue;
          const wasPending = r.status === 'pending';
          const accepted: NearbyRequest = {
            ...r,
            status: 'accepted',
            respondedAt: r.respondedAt ?? Date.now(),
            peerName: r.peerName || connection.display_name,
            sync: { ...r.sync, done: true, outcome: 'connected' },
          };
          patchRequest(r.id, () => accepted);
          // Core sends a combined acceptance and note prompt for Go Live.
          if (wasPending && connection.connection_source !== 'GO_LIVE') notifyAccepted(accepted);
        }
      }

      // Open items that needed no call this round (e.g. a Commit still waiting
      // for our decision) say nothing about the network: ask Ol-ga directly,
      // or a working connection would read as "no internet".
      if (!reached && currentMemberId.current === memberId) await coreApi.getConnectionsFresh().then(() => note(true));
    } catch (e) {
      if (!isNetworkError(e)) note(true);
      else if (currentMemberId.current === memberId) setPrivacyMemberId(null);
    } finally {
      syncing.current = false;
      if (currentMemberId.current === memberId) setOnline(reached);
    }
  }, [memberId, patchRequest, checkPrivacyReachability, visibilityConfirmed, update, refreshDecisions]);
  syncNow.current = () => { void sync(); };

  useEffect(() => {
    if (!loaded) return;
    sync();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void sync();
    }, SYNC_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') sync();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [loaded, sync]);

  // ---- actions ----

  const setAvailable = useCallback(
    async (on: boolean): Promise<AvailableResult> => {
      const revision = ++availabilityRevision.current;
      if (!on) {
        setNearbyUntil(0);
        setIntentText('');
        update((s) => ({ ...s, available: false }));
        return 'OK';
      }
      if (!want) return 'NEED_INTENT';
      if (!savedRef.current.consented) return 'NEED_CONSENT';
      if (!(await checkPrivacyReachability())) return 'PRIVACY_UNAVAILABLE';
      await requestNotificationPermission().catch(() => false);
      if (!maySync.current || currentMemberId.current !== memberId || revision !== availabilityRevision.current)
        return 'PRIVACY_UNAVAILABLE';
      setNearbyUntil(Date.now() + Math.min(7_200_000, generalDurationMs));
      update((s) => ({ ...s, available: true }));
      // Going invisible later keeps the member in Everywhere, not their event.
      setMode('anywhere');
      refreshProfile();
      return 'OK';
    },
    [memberId, update, want, refreshProfile, checkPrivacyReachability, generalDurationMs, setIntentText]
  );

  const sendCommit = useCallback(
    async (peerMemberId: string) => {
      if (!enabled || !(await checkPrivacyReachability()) || !maySync.current ||
          currentMemberId.current !== memberId || !savedRef.current.available) return null;
      const person = peopleRef.current.find((p) => p.card.m === peerMemberId);
      // Already connected (either way round), or a Commit of ours is waiting: don't send another.
      const already =
        savedRef.current.requests.find((r) => r.peer.m === peerMemberId && r.status === 'accepted') ??
        savedRef.current.requests.find((r) => r.direction === 'out' && r.peer.m === peerMemberId && r.status === 'pending');
      if (already) return already;
      if (!person) return null;
      const request: NearbyRequest = {
        id: newIdempotencyKey(),
        direction: 'out',
        peer: person.card,
        createdAt: Date.now(),
        status: 'pending',
        delivered: false,
        sync: {},
      };
      update((s) => ({ ...s, requests: [request, ...s.requests] }));
      setTimeout(() => {
        void sync().then(deliver);
      }, 0);
      return request;
    },
    [enabled, memberId, checkPrivacyReachability, update, deliver, sync]
  );

  const respond = useCallback(
    (requestId: string, accept: boolean) => {
      // A decline isn't sent: like a Commit at an event, they're never told.
      patchRequest(requestId, (r) =>
        r.status !== 'pending' ? r : { ...r, status: accept ? 'accepted' : 'declined', respondedAt: Date.now(), delivered: !accept }
      );
      setBanner((current) => (current?.id === requestId ? null : current));
      setTimeout(() => {
        void sync().then(deliver);
      }, 0);
    },
    [patchRequest, deliver, sync]
  );

  const value = useMemo<NearbyState>(
    () => ({
      mode,
      setMode,
      available: enabled,
      nearbyDeadline: saved.available ? endAt : 0,
      setAvailable,
      grantConsent: () => update((s) => ({ ...s, consented: true })),
      ble,
      people,
      myCard,
      requests: saved.requests.filter((r) => Date.now() - r.createdAt < REQUEST_LIFETIME_MS || r.sync.outcome === 'connected'),
      sendCommit,
      respond,
      passedIds: saved.passedIds,
      pass: (id: string) => update((s) => (s.passedIds.includes(id) ? s : { ...s, passedIds: [...s.passedIds, id] })),
      banner,
      dismissBanner: () => setBanner(null),
      online,
      inRange,
      sendPayload,
      addPayloadListener,
      resetForTesting: () => {
        update((s) => ({ ...EMPTY_NEARBY, intent: s.intent, headline: s.headline, roleCategory: s.roleCategory, offer: s.offer, name: s.name }));
        setCards({});
        setRealScores({});
        setBanner(null);
      },
    }),
    [mode, saved, enabled, endAt, setAvailable, update, ble, people, myCard, sendCommit, respond, banner, online, inRange, sendPayload, addPayloadListener]
  );

  return <NearbyContext.Provider value={value}>{children}</NearbyContext.Provider>;
}

export function useNearby() {
  const ctx = useContext(NearbyContext);
  if (!ctx) throw new Error('useNearby must be used within NearbyProvider');
  return ctx;
}
