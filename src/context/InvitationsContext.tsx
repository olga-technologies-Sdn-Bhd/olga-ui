import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { coreApi } from '../api/core';
import type { PendingInvitation } from '../api/types';
import { safeLogLine } from '../sci/problems';

// Invitations waiting for the signed-in member (matched to their verified phone
// or email). They are answered in Chat > Commits; the Chat tab shows a dot while
// any wait. Failed refreshes keep the last successful snapshot visible.
const REFRESH_MS = 60000;

type InvitationsValue = {
  pending: PendingInvitation[];
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  loadMore: () => Promise<void>;
  retry: () => Promise<void>;
  refresh: () => Promise<void>;
  remove: (invitationId: string) => void;
};

const InvitationsContext = createContext<InvitationsValue>({ pending: [], hasMore: false, loading: false, error: null, retry: async () => undefined, loadMore: async () => undefined, refresh: async () => undefined, remove: () => undefined });

export function InvitationsProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingInvitation[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshing = useRef(false);
  const revision = useRef(0);
  const retryMore = useRef(false);
  const pages = useRef(1);

  const read = useCallback(async (more?: string) => {
    if (refreshing.current) return;
    refreshing.current = true;
    setLoading(true);
    const startedAt = revision.current;
    try {
      // Re-read only pages already displayed on refresh. A failed page never
      // replaces a complete snapshot or advances its continuation.
      let cursor = more;
      let count = 0;
      const seen = new Set<string>();
      const rows: PendingInvitation[] = [];
      do {
        if (cursor) seen.add(cursor);
        const response = await coreApi.listPendingInvitations(cursor);
        if (startedAt !== revision.current) return;
        const list = Array.isArray(response) ? response : response.items;
        if (!Array.isArray(list)) throw new Error('Invalid invitation page');
        rows.push(...list);
        count++;
        cursor = Array.isArray(response) ? undefined : response.next_cursor ?? undefined;
        if (cursor && (typeof cursor !== 'string' || !list.length || seen.has(cursor))) throw new Error('Invalid invitation cursor');
      } while (!more && cursor && count < pages.current);
      pages.current = more ? pages.current + 1 : count;
      setPending(previous => {
        const merged = new Map<string, PendingInvitation>();
        if (more) previous.forEach(row => merged.set(row.invitation_id, row));
        rows.forEach(row => merged.set(row.invitation_id, row));
        return Array.from(merged.values());
      });
      setNext(cursor ?? null);
      setError(null);
    } catch (e) {
      if (startedAt !== revision.current) return;
      retryMore.current = !!more;
      setError(more ? "Couldn't load older invitations." : "Couldn't refresh invitations. The list may be out of date.");
      const line = safeLogLine('Load pending invitations', e);
      if (line) console.warn(line);
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, []);
  const refresh = useCallback(() => read(), [read]);
  const loadMore = useCallback(() => read(next ?? undefined), [read, next]);
  const retry = useCallback(() => retryMore.current ? loadMore() : refresh(), [loadMore, refresh]);

  const remove = useCallback((invitationId: string) => {
    revision.current++;
    setPending((prev) => prev.filter((p) => p.invitation_id !== invitationId));
  }, []);

  // On sign-in, on coming back to the app, and every minute while it is open.
  useEffect(() => {
    // A development Strict Mode effect can remount before the first read completes.
    let mounted = true;
    void Promise.resolve().then(() => { if (mounted) void refresh(); });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refresh();
    }, REFRESH_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      mounted = false;
      revision.current += 1;
      clearInterval(timer);
      sub.remove();
    };
  }, [refresh]);

  const value = useMemo(() => ({ pending, refresh, remove, loading, error, hasMore: !!next, loadMore, retry }),
    [pending, refresh, remove, loading, error, next, loadMore, retry]);
  return <InvitationsContext.Provider value={value}>{children}</InvitationsContext.Provider>;
}

export const useInvitations = () => useContext(InvitationsContext);
