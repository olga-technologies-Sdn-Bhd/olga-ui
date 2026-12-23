import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as Keychain from 'react-native-keychain';
import type { SciContact } from '../api/types';
import { useAuth } from './AuthContext';

// Per-member settings that only live on this phone: the Go Live colour
// (personal and cosmetic, board 15), the filter (no Core field yet) and which
// Home tips are done. Keyed by member so a second account starts fresh.
const SERVICE = 'olga.prefs';

export type GoLiveColorKey = 'charcoal' | 'green' | 'coral' | 'ocean' | 'violet' | 'pearl';

export type Seniority = 'manager' | 'director' | 'c-level';

export type MatchFilters = {
  minMatch: number;
  lookingFor: string[];
  industries: string[];
  seniority: Seniority;
  // Both off by default (board 07).
  allowNearMatches: boolean; // Commits from below your bar
  shareIntentChanges: boolean;
};

export const DEFAULT_FILTERS: MatchFilters = {
  minMatch: 74,
  lookingFor: [],
  industries: [],
  seniority: 'director',
  allowNearMatches: false,
  shareIntentChanges: false,
};

// Home tips (board 01): each disappears once the member does the action and
// never comes back.
// eventGuide: the one-time "How Ol-ga events work" sheet on an event page.
export type TipKey = 'wentLive' | 'savedFilter' | 'confirmedMeeting' | 'eventGuide';

// How long Go Live lasts (GOL-02): minutes, or until the event ends.
export type LiveDuration = 30 | 60 | 90 | 120 | 'event';

// How a meeting went, kept on this device only: Core records that the meeting
// happened (relationship outcome) but has no place yet for the rating or the
// private note.
export type MeetingRating = 'strong' | 'useful' | 'not_fit';
export type MeetingAnswer = {
  rating?: MeetingRating;
  note?: string;
  outcomeId?: string;
  verified?: boolean;
  answeredAt?: number;
  // "Not yet": ask again after this time.
  snoozedUntil?: number;
};

// Who can see me (prototype). Kept on this phone: Core has no setting for
// these yet. Paused blocks Go Live and Anywhere in the app.
export type CommitFrom = 'fits' | 'above70' | 'sci';
export type Privacy = { paused: boolean; commitFrom: CommitFrom; showIntent: boolean };
export const DEFAULT_PRIVACY: Privacy = { paused: false, commitFrom: 'above70', showIntent: true };
// Your own notes on someone in your network (this phone only, never sent).
// `who`: kept with a dated step, so Updates can name the person and open their page.
export type ContactNote = { note?: string; step?: string; stepDone?: boolean; due?: string; who?: { contact: SciContact; role?: string } };

export type MemberPrefs = {
  goLiveColor: GoLiveColorKey;
  liveDuration: LiveDuration;
  filters: MatchFilters;
  tipsDone: Partial<Record<TipKey, true>>;
  // By the other member's ID.
  meetings: Record<string, MeetingAnswer>;
  privacy: Privacy;
  contactNotes: Record<string, ContactNote>;
  // Updates already shown on the Updates screen, newest last (the bell's dot).
  seenUpdates: string[];
};

const DEFAULT_PREFS: MemberPrefs = { goLiveColor: 'charcoal', liveDuration: 60, filters: DEFAULT_FILTERS, tipsDone: {}, meetings: {}, privacy: DEFAULT_PRIVACY, contactNotes: {}, seenUpdates: [] };
const ASK_AGAIN_MS = 24 * 3600 * 1000;

type PrefsState = {
  initialPrivacy?: Privacy | null;
  prefs: MemberPrefs;
  setGoLiveColor: (color: GoLiveColorKey) => void;
  setLiveDuration: (duration: LiveDuration) => void;
  setFilters: (filters: MatchFilters) => void;
  completeTip: (tip: TipKey) => void;
  snoozeMeeting: (memberId: string) => void;
  saveMeeting: (memberId: string, answer: MeetingAnswer) => void;
  setPrivacy: (change: Partial<Privacy>) => void;
  setContactNote: (linkId: string, change: Partial<ContactNote>) => void;
  markUpdatesSeen: (keys: string[]) => void;
};

const PrefsContext = createContext<PrefsState | undefined>(undefined);

type Stored = Record<string, Partial<MemberPrefs>>;

async function loadAll(): Promise<Stored> {
  try {
    const result = await Keychain.getGenericPassword({ service: SERVICE });
    return result ? (JSON.parse(result.password) as Stored) : {};
  } catch {
    return {};
  }
}

function withDefaults(stored?: Partial<MemberPrefs>): MemberPrefs {
  return {
    ...DEFAULT_PREFS,
    ...stored,
    // Older filters may lack newer fields (or use an old seniority value).
    filters: { ...DEFAULT_FILTERS, ...stored?.filters },
    tipsDone: { ...stored?.tipsDone },
    meetings: { ...stored?.meetings },
    privacy: { ...DEFAULT_PRIVACY, ...stored?.privacy },
    contactNotes: stored?.contactNotes ?? {},
    seenUpdates: stored?.seenUpdates ?? [],
  };
}

export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const { memberId } = useAuth();
  const [prefs, setPrefs] = useState<MemberPrefs>(DEFAULT_PREFS);
  const [initial, setInitial] = useState<{ member: typeof memberId; privacy: Privacy | null }>();
  const all = useRef<Stored>({});

  useEffect(() => {
    let cancelled = false;
    setPrefs(DEFAULT_PREFS);
    loadAll().then((stored) => {
      if (cancelled) return;
      const saved = memberId ? stored[memberId]?.privacy : undefined;
      setInitial({ member: memberId, privacy: saved ? { ...DEFAULT_PRIVACY, ...saved } : null });
      all.current = stored;
      setPrefs(withDefaults(memberId ? stored[memberId] : undefined));
    });
    return () => {
      cancelled = true;
    };
  }, [memberId]);

  const update = useCallback(
    (change: (current: MemberPrefs) => MemberPrefs) => {
      setPrefs((current) => {
        const next = change(current);
        // Nothing changed: no save, and no new prefs object to re-render with.
        if (next === current || JSON.stringify(next) === JSON.stringify(current)) return current;
        if (memberId) {
          all.current = { ...all.current, [memberId]: next };
          Keychain.setGenericPassword(SERVICE, JSON.stringify(all.current), {
            service: SERVICE,
            accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          }).catch(() => {});
        }
        return next;
      });
    },
    [memberId]
  );

  // The setters stay the same between renders (they only change with the
  // member), so screens can list them in effect dependencies without the
  // effect running again after every save.
  const actions = useMemo(
    () => ({
      setGoLiveColor: (goLiveColor: GoLiveColorKey) => update((p) => ({ ...p, goLiveColor })),
      setLiveDuration: (liveDuration: LiveDuration) => update((p) => ({ ...p, liveDuration })),
      setFilters: (filters: MatchFilters) =>
        update((p) => ({ ...p, filters, tipsDone: { ...p.tipsDone, savedFilter: true } })),
      completeTip: (tip: TipKey) =>
        update((p) => (p.tipsDone[tip] ? p : { ...p, tipsDone: { ...p.tipsDone, [tip]: true } })),
      snoozeMeeting: (other: string) =>
        update((p) => ({ ...p, meetings: { ...p.meetings, [other]: { ...p.meetings[other], snoozedUntil: Date.now() + ASK_AGAIN_MS } } })),
      saveMeeting: (other: string, answer: MeetingAnswer) =>
        update((p) => ({
          ...p,
          tipsDone: { ...p.tipsDone, confirmedMeeting: true },
          meetings: { ...p.meetings, [other]: { ...answer, answeredAt: Date.now() } },
        })),
      setPrivacy: (change: Partial<Privacy>) => update((p) => ({ ...p, privacy: { ...p.privacy, ...change } })),
      setContactNote: (linkId: string, change: Partial<ContactNote>) =>
        update((p) => ({ ...p, contactNotes: { ...p.contactNotes, [linkId]: { ...p.contactNotes[linkId], ...change } } })),
      // Unchanged prefs (nothing new) save nothing. Keeps the newest 300.
      markUpdatesSeen: (keys: string[]) =>
        update((p) => {
          const fresh = keys.filter((k) => !p.seenUpdates.includes(k));
          return fresh.length ? { ...p, seenUpdates: [...p.seenUpdates, ...fresh].slice(-300) } : p;
        }),
    }),
    [update]
  );
  const initialPrivacy = initial && initial.member === memberId ? initial.privacy : undefined;
  const value = useMemo(() => ({ prefs, initialPrivacy, ...actions }), [prefs, initialPrivacy, actions]);

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs() {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error('usePrefs must be used within PrefsProvider');
  return ctx;
}
