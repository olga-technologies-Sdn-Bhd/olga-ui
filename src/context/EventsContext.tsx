import { CalendarX } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, getMemberId, INVALID_RESPONSE, isTransient, newIdempotencyKey, REQUEST_CANCELLED } from '../api/client';
import { coreApi, CoreEvent } from '../api/core';
import { useAuth } from './AuthContext';
import { showDialog } from '../components/DialogHost';
import { droppedBecauseCancelled } from '../events/notices';
import { answerInvitation } from '../events/invitations';

type EventsState = {
  events: CoreEvent[] | null; // null until the first load finishes
  error: string | null;
  refresh: () => Promise<void>;
  // Screen focus: refetches only if the list is older than FOCUS_REFRESH_MS.
  refreshIfStale: () => void;
  // Latest data for an event (admins can edit name, times, venue); undefined
  // while loading or when it's gone from the list.
  getEvent: (eventId: string) => CoreEvent | undefined;
  // True once the list has loaded and this event is no longer in it: an
  // admin cancelled or unpublished it (GET /v1/events lists PUBLISHED only).
  isGone: (eventId: string) => boolean;
  // Called on 404 EVENT_NOT_FOUND from register / live-mode / presence.
  markGone: (eventId: string) => void;
  // POST /v1/events/{id}/register, then marks the event registered right away
  // and refetches in the background (attendee_count). Throws ApiError.
  register: (eventId: string) => Promise<void>;
  // Accept or decline a host's invitation to an event.
  answer: (eventId: string, accept: boolean) => Promise<void>;
  confirmCheckIn: (eventId: string) => void;
};

const FOCUS_REFRESH_MS = 30000;

const EventsContext = createContext<EventsState | undefined>(undefined);

// is_registered comes from the server (GET /v1/events with X-Member-Id); a
// missing field (no member / older server) means not registered.
export function isRegistered(event: CoreEvent) {
  return event.is_registered === true;
}

export function EventsProvider({ children }: { children: React.ReactNode }) {
  const [events, setEvents] = useState<CoreEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const loadSeq = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const registerKeys = useRef(new Map<string, string>());
  const answerKeys = useRef(new Map<string, string>());
  const lastLoadedAt = useRef(0);
  const eventsRef = useRef<CoreEvent[] | null>(null);
  // The cancellation notice is shown once per event.
  const notified = useRef<Set<string>>(new Set());
  const { memberId } = useAuth();

  const notifyCancelled = useCallback((ids: string[]) => {
    const fresh = ids.filter((id) => !notified.current.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => notified.current.add(id));
    showDialog('Event cancelled', 'This event was cancelled.', undefined, { icon: CalendarX });
  }, []);

  const applyEvents = useCallback(
    (next: CoreEvent[]) => {
      const previous = eventsRef.current ?? [];
      const nextIds = new Set(next.map((e) => e.event_id));
      const removed = previous.filter((e) => !nextIds.has(e.event_id));
      eventsRef.current = next;
      setEvents(next);
      setGone((prev) => {
        const merged = new Set([...prev].filter((id) => !nextIds.has(id)));
        removed.forEach((e) => merged.add(e.event_id));
        return merged;
      });
      // A removed reservation may have ended or been cancelled. Confirm
      // cancellation with Core before showing the notice.
      const member = getMemberId();
      const candidates = removed.filter((e) => (isRegistered(e) || e.registration_status === 'INVITED') && droppedBecauseCancelled(e));
      if (member && candidates.length) {
        void Promise.all(candidates.map(e => coreApi.getEventHistoryItem(e.event_id).catch(() => null))).then(items => {
          if (getMemberId() !== member) return;
          notifyCancelled(items.flatMap(e => e?.status === 'CANCELLED' ? [e.event_id] : []));
        });
      }
    },
    [notifyCancelled]
  );

  const refresh = useCallback(async () => {
    const seq = ++loadSeq.current;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    try {
      const { value, fromCache } = await coreApi.getEvents({ signal: controller.signal });
      if (seq !== loadSeq.current) return; // a newer load won
      if (!Array.isArray(value)) throw new ApiError(200, INVALID_RESPONSE, 'Unexpected event list');
      if (fromCache) {
        setEvents((previous) => previous ?? value);
        setError('Showing saved events. Pull down to refresh.');
        return;
      }
      lastLoadedAt.current = Date.now();
      applyEvents(value);
      setError(null);
    } catch (e) {
      if (seq !== loadSeq.current || (e instanceof ApiError && e.code === REQUEST_CANCELLED)) return;
      if (e instanceof ApiError && __DEV__) console.warn(`Events load failed (${e.code}), correlation_id=${e.correlationId ?? 'none'}`);
      setError("Couldn't refresh events. Try again.");
    }
  }, [applyEvents]);

  const refreshIfStale = useCallback(() => {
    if (Date.now() - lastLoadedAt.current >= FOCUS_REFRESH_MS) refresh();
  }, [refresh]);

  // is_registered is per member: drop the previous member's list and reload.
  useEffect(() => {
    loadSeq.current++;
    loadController.current?.abort();
    registerKeys.current.clear();
    answerKeys.current.clear();
    eventsRef.current = null;
    lastLoadedAt.current = 0;
    notified.current = new Set();
    setEvents(null);
    setGone(new Set());
    setError(null);
    if (memberId) refresh();
    return () => {
      loadSeq.current += 1;
      loadController.current?.abort();
    };
  }, [memberId, refresh]);

  const markGone = useCallback(
    (eventId: string) => {
      setGone((prev) => (prev.has(eventId) ? prev : new Set(prev).add(eventId)));
      refresh();
    },
    [refresh]
  );

  const getEvent = useCallback((eventId: string) => events?.find((e) => e.event_id === eventId), [events]);
  const isGone = useCallback(
    (eventId: string) => gone.has(eventId) || (events !== null && !error && !events.some((e) => e.event_id === eventId)),
    [gone, events, error]
  );

  const answer = useCallback(
    async (eventId: string, accept: boolean) => {
      let status: string;
      try {
        status = await answerInvitation(coreApi, eventId, accept, answerKeys.current, newIdempotencyKey);
      } catch (e) {
        refresh();
        throw e;
      }
      setEvents((prev) => prev?.map((ev) => (ev.event_id === eventId
        ? { ...ev, registration_status: status, is_registered: status === 'REGISTERED' || status === 'CHECKED_IN' }
        : ev)) ?? prev);
      refresh();
    },
    [refresh]
  );

  const register = useCallback(
    async (eventId: string) => {
      const keys = registerKeys.current;
      const key = keys.get(eventId) ?? newIdempotencyKey();
      keys.set(eventId, key);
      try {
        const registration = await coreApi.registerForEvent(eventId, { idempotencyKey: key, timeoutMs: 20000 });
        if (registration?.event_id !== eventId) throw new ApiError(200, INVALID_RESPONSE, 'Unexpected registration response');
        if (keys.get(eventId) !== key) return;
        keys.delete(eventId);
      } catch (e) {
        if (keys.get(eventId) !== key) throw e;
        if (!isTransient(e) && e instanceof ApiError && e.status < 500 && e.code !== INVALID_RESPONSE) keys.delete(eventId);
        if (e instanceof ApiError && e.code === 'EVENT_NOT_FOUND') markGone(eventId);
        if (e instanceof ApiError && e.code === 'EVENT_CAPACITY_EXCEEDED') {
          // The last seat went while they were looking at it.
          setEvents((prev) => prev?.map((ev) => (ev.event_id === eventId ? { ...ev, remaining_seats: 0 } : ev)) ?? prev);
          refresh();
        }
        throw e;
      }
      setEvents((prev) => prev?.map((ev) => (ev.event_id === eventId ? { ...ev, is_registered: true } : ev)) ?? prev);
      refresh();
    },
    [markGone, refresh]
  );

  const confirmCheckIn = useCallback((eventId: string) => {
    const update = (items: CoreEvent[] | null) => items?.map((event) => event.event_id === eventId
      ? { ...event, is_registered: true, registration_status: 'CHECKED_IN' as const }
      : event) ?? null;
    eventsRef.current = update(eventsRef.current);
    setEvents(update);
    void refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ events, error, refresh, refreshIfStale, getEvent, isGone, markGone, register, answer, confirmCheckIn }),
    [events, error, refresh, refreshIfStale, getEvent, isGone, markGone, register, answer, confirmCheckIn]
  );
  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>;
}

export function useEvents() {
  const ctx = useContext(EventsContext);
  if (!ctx) throw new Error('useEvents must be used within EventsProvider');
  return ctx;
}
