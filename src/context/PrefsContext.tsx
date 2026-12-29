import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { loadMemberPrefs, saveMemberPrefs } from './memberPrefsStore';
import type { SciContact } from '../api/types';
import { useAuth } from './AuthContext';
import { setStepReminder } from '../reminders/stepReminder';

// Per-member settings that only live on this phone: the Go Live colour
// (personal and cosmetic, board 15), the filter (no Core field yet) and which
// Home tips are done. Keyed by member so a second account starts fresh.

export type GoLiveColorKey = 'charcoal' | 'green' | 'coral' | 'ocean' | 'violet' | 'pearl';

export type Seniority = 'manager' | 'director' | 'c-level' | 'founder' | 'vp' | 'individual';

export type MatchFilters = {
  minMatch: number;
  lookingFor: string[];
  industries: string[];
  seniority: Seniority;
  allowNearMatches: boolean; // Commits from below your bar
  shareIntentChanges: boolean;
};

export const DEFAULT_FILTERS: MatchFilters = {
  minMatch: 74,
  lookingFor: [],
  industries: [],
  seniority: 'director',
  allowNearMatches: true,
  shareIntentChanges: true,
};

// Home tips (board 01): each disappears once the member does the action and
// never comes back.
// eventGuide: the one-time "How Ol-ga events work" sheet on an event page.
export type TipKey = 'wentLive' | 'savedFilter' | 'confirmedMeeting' | 'eventGuide';

// Session length in whole minutes.
export type LiveDuration = number;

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
export const DEFAULT_PRIVACY: Privacy = { paused: false, commitFrom: 'fits', showIntent: true };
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
  meetingNotes: Record<string, string>;
  privacy: Privacy;
  contactNotes: Record<string, ContactNote>;
  // Updates already shown on the Updates screen, newest last (the bell's dot).
  seenUpdates: string[];
};

const DEFAULT_PREFS: MemberPrefs = { goLiveColor: 'charcoal', liveDuration: 60, filters: DEFAULT_FILTERS, tipsDone: {}, meetings: {}, meetingNotes: {}, privacy: DEFAULT_PRIVACY, contactNotes: {}, seenUpdates: [] };
const ASK_AGAIN_MS = 24 * 3600 * 1000;

type PrefsState = {
  initialPrivacy?: Privacy | null;
  prefs: MemberPrefs;
  setGoLiveColor: (color: GoLiveColorKey) => void;
  setLiveDuration: (duration: LiveDuration) => void;
  setFilters: (filters: MatchFilters) => void;
  completeTip: (tip: TipKey) => void;
  snoozeMeeting: (memberId: string) => void;
  saveMeeting: (memberId: string, answer: MeetingAnswer, interactionId?: string) => void;
  saveMeetingNote: (interactionId: string, note: string) => void;
  setPrivacy: (change: Partial<Privacy>) => void;
  setContactNote: (linkId: string, change: Partial<ContactNote>) => void;
  markUpdatesSeen: (keys: string[]) => void;
};

const PrefsContext = createContext<PrefsState | undefined>(undefined);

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

  useEffect(() => {
    let cancelled = false;
    setPrefs(DEFAULT_PREFS);
    const load = memberId ? loadMemberPrefs(memberId) : Promise.resolve(undefined);
    load.catch(() => undefined).then((stored) => {
      if (cancelled) return;
      const saved = stored?.privacy;
      setInitial({ member: memberId, privacy: saved ? { ...DEFAULT_PRIVACY, ...saved } : null });
      const loaded = withDefaults(stored);
      setPrefs(loaded);
      if (memberId) {
        for (const [linkId, note] of Object.entries(loaded.contactNotes)) {
          if (note.who && note.due && note.step && !note.stepDone) {
            void setStepReminder(memberId, linkId, note.due, true);
          }
        }
      }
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
        if (memberId) void saveMemberPrefs(memberId, next).catch(() => {});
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
      saveMeetingNote: (interactionId: string, note: string) =>
        update((p) => ({ ...p, meetingNotes: { ...p.meetingNotes, [interactionId]: note } })),
      saveMeeting: (other: string, answer: MeetingAnswer, interactionId?: string) =>
        update((p) => ({
          ...p,
          tipsDone: { ...p.tipsDone, confirmedMeeting: true },
          meetingNotes: interactionId && answer.note ? { ...p.meetingNotes, [interactionId]: answer.note } : p.meetingNotes,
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
