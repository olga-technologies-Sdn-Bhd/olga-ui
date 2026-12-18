import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircleAlert } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { newIdempotencyKey, withRetries } from '../../api/client';
import { coreApi } from '../../api/core';
import type { OpenedInvitation } from '../../api/types';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { clearInviteToken, heldInviteToken } from '../../navigation/inviteLinks';
import { HomeStackParamList } from '../../navigation/types';
import { acceptProblem, EXPIRED_INVITATION, openProblem } from '../../sci/invitations';
import { safeLogLine } from '../../sci/problems';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { semibold, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<HomeStackParamList, 'AcceptInvitation'>;

// Someone opened an invitation link. The token is read from memory (never from
// navigation state) and accepting is the member's own tap.
export function AcceptInvitationScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const token = useRef(heldInviteToken(route.params.revision)).current;
  // One key for this invitation: trying again after a lost answer is safe.
  const key = useRef(newIdempotencyKey()).current;
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [stuck, setStuck] = useState<string | null>(null);
  // Who sent it, once Ol-ga says; null while loading or if it couldn't say.
  const [opened, setOpened] = useState<OpenedInvitation | null>(null);
  const [opening, setOpening] = useState(!!token);

  // Opening the link tells the sender it was seen and says who sent it.
  useEffect(() => {
    if (!token) return;
    let live = true;
    coreApi
      .openInvitation(token)
      .then((o) => {
        if (!live) return;
        setOpened(o);
        if (o.status === 'EXPIRED' || o.status === 'REVOKED') {
          clearInviteToken(token);
          setStuck(o.status === 'EXPIRED' ? EXPIRED_INVITATION : "This invitation isn't valid any more. Ask the person who sent it for a new one.");
        }
      })
      .catch((e) => {
        if (!live) return;
        const line = safeLogLine('Open invitation', e);
        if (line) console.warn(line);
        const problem = openProblem(e);
        if (problem) {
          clearInviteToken(token);
          setStuck(problem);
        }
      })
      .finally(() => live && setOpening(false));
    return () => {
      live = false;
    };
  }, [token]);

  const accept = async () => {
    if (!token || busy) return;
    setBusy(true);
    try {
      await withRetries((timeoutMs) => coreApi.acceptInvitation(token, { idempotencyKey: key, timeoutMs }));
      clearInviteToken(token);
      setRequested(true);
    } catch (e) {
      const problem = acceptProblem(e);
      const line = safeLogLine('Accept invitation', e);
      if (line) console.warn(line);
      if (problem.final) {
        clearInviteToken(token);
        setStuck(problem.message);
      } else {
        showDialog("Couldn't accept", problem.message, undefined, { icon: CircleAlert, tone: 'danger' });
      }
    } finally {
      setBusy(false);
    }
  };

  const notNow = () => {
    clearInviteToken(token);
    navigation.goBack();
  };


  return (
    <Screen>
      <BackHeader onBack={notNow} title="Invitation" />
      {requested ? (
        <>
          <Card>
            <Text style={styles.title}>Request sent</Text>
            <Text style={styles.body}>
              {`We've asked ${opened?.inviter_display_name ?? 'the person who invited you'} to confirm. You'll be connected and can chat once they accept.`}
            </Text>
          </Card>
          <Button track="invitation_done" label="Done" onPress={() => navigation.goBack()} />
        </>
      ) : stuck || !token ? (
        <Card>
          <Text style={styles.body}>{stuck ?? 'There is no invitation to accept here.'}</Text>
        </Card>
      ) : (
        <>
          <Card>
            <Text style={styles.title}>{opened ? `${opened.inviter_display_name} invited you to connect` : "You've been invited to connect"}</Text>
            {opened?.venture_name ? <Text style={styles.note}>{opened.venture_name}</Text> : null}
            <Text style={styles.body}>
              {opened
                ? `If you accept, ${opened.inviter_display_name} confirms and then you're connected and can chat.`
                : "Someone you know invited you on Ol-ga. If you accept, they confirm and then you're connected and can chat."}
            </Text>
          </Card>
          <Button track="accept" label="Accept" loading={busy || opening} onPress={accept} />
          <Button track="not_now" label="Not now" variant="secondary" onPress={notNow} />
        </>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    title: { fontSize: typeSize.section, fontWeight: semibold, color: colors.text, marginBottom: 6 },
    body: { fontSize: 13, lineHeight: 19, color: colors.text },
    note: { fontSize: 12, lineHeight: 17, color: colors.muted, marginBottom: 6 },
  });
