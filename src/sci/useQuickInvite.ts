import { useCallback, useRef, useState } from 'react';
import { CircleAlert } from 'lucide-react-native';
import { Share } from 'react-native';
import { newIdempotencyKey, withRetries } from '../api/client';
import { coreApi } from '../api/core';
import { showDialog } from '../components/DialogHost';
import { haptics } from '../utils/haptics';
import { INVITE_VALID_DAYS } from './contacts';
import { newId } from './ids';
import { inviteUrl } from './inviteLink';
import { inviteMessage, inviteProblem } from './invitations';
import { safeLogLine } from './problems';

export type QuickInviteState = 'sending' | 'sent';

// Invite one person already in the member's contacts (they have a link_id)
// in a single tap: one invitation, then the phone's share sheet with the
// link, exactly as the Invite screen sends it. A retry after a failure reuses
// the same batch and idempotency key, so nobody gets two invitations.
export function useQuickInvite(ventureId?: string) {
  const [state, setState] = useState<Record<string, QuickInviteState>>({});
  const attempts = useRef(new Map<string, { batchId: string; key: string }>());
  // Links made in this session, so "Invited" can share one again. Memory
  // only: the token is a secret and is never stored or logged.
  const links = useRef(new Map<string, string>());

  const invite = useCallback(
    async (linkId: string) => {
      if (state[linkId]) return;
      haptics.tap();
      let a = attempts.current.get(linkId);
      if (!a) {
        a = { batchId: newId('batch'), key: newIdempotencyKey() };
        attempts.current.set(linkId, a);
      }
      const { batchId, key } = a;
      setState((s) => ({ ...s, [linkId]: 'sending' }));
      try {
        const batch = await withRetries((timeoutMs) =>
          coreApi.createInviteBatch(
            { batch_id: batchId, ...(ventureId ? { venture_id: ventureId } : {}), link_ids: [linkId], expires_in_days: INVITE_VALID_DAYS },
            { idempotencyKey: key, timeoutMs }
          )
        );
        attempts.current.delete(linkId);
        setState((s) => ({ ...s, [linkId]: 'sent' }));
        haptics.success();
        const token = batch.invitations.find((i) => i.link_id === linkId)?.token ?? batch.invitations[0]?.token;
        if (token) {
          links.current.set(linkId, token);
          Share.share({ message: inviteMessage(inviteUrl(token)) }).catch(() => undefined);
        }
      } catch (e) {
        const problem = inviteProblem(e);
        if (problem.restart) attempts.current.delete(linkId);
        const line = safeLogLine('Quick invite', e);
        if (line) console.warn(line);
        setState((s) => {
          const next = { ...s };
          delete next[linkId];
          return next;
        });
        showDialog("Couldn't send the invitation", problem.message, undefined, { icon: CircleAlert, tone: 'danger' });
      }
    },
    [state, ventureId]
  );

  // Share a link made in this session again (e.g. the share sheet was closed).
  const canShareAgain = useCallback((linkId: string) => links.current.has(linkId), []);
  const shareAgain = useCallback((linkId: string) => {
    const token = links.current.get(linkId);
    if (token) Share.share({ message: inviteMessage(inviteUrl(token)) }).catch(() => undefined);
  }, []);

  return { inviteState: state, invite, canShareAgain, shareAgain };
}
