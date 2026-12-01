import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { coreApi } from '../api/core';
import type { PendingInvitation } from '../api/types';
import { safeLogLine } from '../sci/problems';

// Invitations waiting for the signed-in member (matched to their verified phone
// or email). They are answered in Chat > Commits; the Chat tab shows a dot while
// any wait. Nothing shows when there are none or Ol-ga can't be reached.
const REFRESH_MS = 60000;

type InvitationsValue = {
  pending: PendingInvitation[];
  refresh: () => Promise<void>;
  remove: (invitationId: string) => void;
};

const InvitationsContext = createContext<InvitationsValue>({ pending: [], refresh: async () => undefined, remove: () => undefined });

export function InvitationsProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingInvitation[]>([]);

  const refresh = useCallback(async () => {
    try {
      const list = await coreApi.listPendingInvitations();
      setPending(Array.isArray(list) ? list : []);
    } catch (e) {
      const line = safeLogLine('Load pending invitations', e);
      if (line) console.warn(line);
    }
  }, []);

  const remove = useCallback((invitationId: string) => {
    setPending((prev) => prev.filter((p) => p.invitation_id !== invitationId));
  }, []);

  // On sign-in, on coming back to the app, and every minute while it is open.
  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refresh();
    }, REFRESH_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [refresh]);

  const value = useMemo(() => ({ pending, refresh, remove }), [pending, refresh, remove]);
  return <InvitationsContext.Provider value={value}>{children}</InvitationsContext.Provider>;
}

export const useInvitations = () => useContext(InvitationsContext);
