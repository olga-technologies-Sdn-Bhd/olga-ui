import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ImportedContact, InvitationStatus, Meeting } from '../../api/types';
import { canResend, INVITE_STATUS_LABEL, invitedName } from '../../sci/invitations';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';
import { Avatar } from '../Avatar';
import { Button } from '../Button';

type Props = {
  person: ImportedContact;
  chats: Meeting[];
  // The invitation a new link is being made for, if any.
  resending: string | null;
  onResend: (person: ImportedContact) => void;
  onMessage: (conversationId: string, memberId: string) => void;
  // After the button: the "more" menu, where there is one.
  trailing?: React.ReactNode;
};

function pill(status: InvitationStatus | null | undefined, colors: ThemeColors) {
  if (status === 'ACCEPTED') return { backgroundColor: colors.positiveSoft, color: colors.positive };
  if (status === 'OPENED') return { backgroundColor: colors.accentSoft, color: colors.accent };
  if (status === 'EXPIRED') return { backgroundColor: colors.tintAmber, color: colors.onTintAmber };
  return { backgroundColor: colors.surface2, color: colors.muted };
}

// Someone the member invited: who it is, where their invite stands, and the one
// thing to do next (message them, or send a new link). The same row on the
// contacts screen and on "See all".
export function InvitedRow({ person, chats, resending, onResend, onMessage, trailing }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const status = person.invitation_status;
  const { backgroundColor, color } = pill(status, colors);
  const memberId = person.contact_member_id;
  const chat = memberId ? chats.find((c) => c.member_id === memberId)?.conversation_id : undefined;
  const name = invitedName(person, chats);
  return (
    <View style={styles.row}>
      <Avatar initials={initialsOf(name)} memberId={status === 'ACCEPTED' ? memberId || undefined : undefined} />
      <View style={styles.text}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        <View style={[styles.pill, { backgroundColor }]}>
          <Text style={[styles.pillText, { color }]}>{status ? INVITE_STATUS_LABEL[status] : 'Not invited'}</Text>
        </View>
      </View>
      {status === 'ACCEPTED' && memberId && chat ? (
        <Button track="invited_message" label="Message" accessibilityLabel={`Message ${name}`} small onPress={() => onMessage(chat, memberId)} />
      ) : person.can_invite && person.invitation_id && canResend(status) ? (
        <Button track="invited_resend" label="Resend" accessibilityLabel={`Resend the invite to ${name}`} small variant="secondary" loading={resending === person.invitation_id} onPress={() => onResend(person)} />
      ) : null}
      {trailing}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    text: { flex: 1, gap: 4, alignItems: 'flex-start' },
    name: { fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    pill: { borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3 },
    pillText: { fontSize: 11.5, fontWeight: semibold },
  });
