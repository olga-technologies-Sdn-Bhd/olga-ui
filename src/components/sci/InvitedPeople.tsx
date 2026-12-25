import { useFocusEffect } from '@react-navigation/native';
import { CircleAlert } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { newIdempotencyKey, withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import type { ImportedContact, Meeting } from '../../api/types';
import { INVITE_VALID_DAYS } from '../../sci/contacts';
import { inviteUrl } from '../../sci/inviteLink';
import { inviteMessage, invitedPeople, loadImportedContacts, resendProblem } from '../../sci/invitations';
import { safeLogLine } from '../../sci/problems';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';
import { showDialog } from '../DialogHost';
import { InvitedRow } from './InvitedRow';
import { PressScale } from './PressScale';

// Only the latest few are shown here; "See all" has the rest.
const SHOWN = 3;

type Props = {
  onSeeAll: () => void;
  onMessage: (conversationId: string, memberId: string) => void;
};

// "People you invited", on the contacts screen: who it was, where their invite
// stands, and the one thing to do next (message them, or send a new link).
export function InvitedPeople({ onSeeAll, onMessage }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [people, setPeople] = useState<ImportedContact[]>([]);
  // For the people who accepted: their Ol-ga name, and the chat with them.
  const [chats, setChats] = useState<Meeting[]>([]);
  const [resending, setResending] = useState<string | null>(null);
  // One key per invitation being sent again, kept until it works.
  const keys = useRef<Record<string, string>>({});

  const load = useCallback(() => {
    loadImportedContacts()
      .then((list) => {
        const invited = invitedPeople(list);
        setPeople(invited);
        if (!invited.some((p) => p.invitation_status === 'ACCEPTED')) return;
        return coreApi.getMeetings().then((page) => setChats(page?.items ?? []));
      })
      .catch((e) => {
        const line = safeLogLine('Load invited people', e);
        if (line) console.warn(line);
      });
  }, []);

  useFocusEffect(load);

  // A new link for someone already invited: the old link stops working.
  const resend = async (person: ImportedContact) => {
    const invitationId = person.invitation_id;
    if (!invitationId || resending) return;
    const key = (keys.current[invitationId] ??= newIdempotencyKey());
    setResending(invitationId);
    try {
      const sent = await withRetries((timeoutMs) => coreApi.resendInvitation(invitationId, INVITE_VALID_DAYS, { idempotencyKey: key, timeoutMs }));
      delete keys.current[invitationId];
      load();
      Share.share({ message: inviteMessage(inviteUrl(sent.token)) }).catch(() => undefined);
    } catch (e) {
      const line = safeLogLine('Resend invitation', e);
      if (line) console.warn(line);
      showDialog("Couldn't create a new link", resendProblem(e), undefined, { icon: CircleAlert, tone: 'danger' });
    } finally {
      setResending(null);
    }
  };

  if (!people.length) return null;

  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          People you invited <Text style={styles.count}>{people.length}</Text>
        </Text>
        <PressScale track="invited_see_all" onPress={onSeeAll} style={styles.seeAll} accessibilityRole="button" accessibilityLabel="See all people you invited">
          <Text style={styles.seeAllText}>See all</Text>
        </PressScale>
      </View>
      {people.slice(0, SHOWN).map((p) => (
        <InvitedRow key={p.link_id} person={p} chats={chats} resending={resending} onResend={resend} onMessage={onMessage} />
      ))}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { fontSize: 16, fontWeight: semibold, color: colors.text },
    count: { fontWeight: '400', color: colors.muted },
    seeAll: { minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
    seeAllText: { fontSize: typeSize.supporting, fontWeight: semibold, color: colors.accent },
  });
