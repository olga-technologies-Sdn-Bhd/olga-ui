import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { hostingError, invitable, withNames } from '../../events/hosting';
import { EventsStackParamList } from '../../navigation/types';
import { initialsOf } from '../../sci/visual';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';

type Props = NativeStackScreenProps<EventsStackParamList, 'InviteGuests'>;

// Pick people from your network to invite to an event you host.
export function InviteGuestsScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { eventId } = route.params;
  const [people, setPeople] = useState<{ memberId: string; name: string }[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per selection, so a retry doesn't send the invitations twice.
  const key = useRef(newIdempotencyKey());

  useEffect(() => {
    let active = true;
    const conversations = coreApi.getMeetings().then((page) => page.items, () => []);
    Promise.all([coreApi.getConnectionsFresh(), coreApi.getHostedEventDashboard(eventId), conversations]).then(
      ([connections, dashboard, named]) => active && setPeople(invitable(withNames(connections, named), dashboard.invitations)),
      (e) => active && setError(hostingError(e)),
    );
    return () => {
      active = false;
    };
  }, [eventId]);

  function toggle(memberId: string) {
    key.current = newIdempotencyKey();
    setError(null);
    setChosen((ids) => (ids.includes(memberId) ? ids.filter((id) => id !== memberId) : [...ids, memberId]));
  }

  async function send() {
    if (sending || chosen.length === 0) return;
    setSending(true);
    setError(null);
    try {
      const event = await coreApi.getHostedEvent(eventId);
      await coreApi.inviteToHostedEvent(eventId, chosen, event.e_tag, key.current);
      navigation.goBack();
    } catch (e) {
      setError(hostingError(e));
      setSending(false);
    }
  }

  return (
    <Screen contentStyle={styles.content}>
      <BackHeader onBack={() => navigation.goBack()} title="Invite people" />
      {people === null && !error && <Text style={styles.note}>Loading your network…</Text>}
      {people?.length === 0 && <Text style={styles.note}>There’s no one left to invite. People appear here once you’re connected.</Text>}
      {people?.map((person) => {
        const on = chosen.includes(person.memberId);
        return (
          <Pressable track="invite_guest_toggle"
            key={person.memberId}
            onPress={() => toggle(person.memberId)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={person.name}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <Avatar memberId={person.memberId} initials={initialsOf(person.name)} size="md" />
            <Text style={styles.name} numberOfLines={1}>{person.name}</Text>
            <View style={[styles.box, on && styles.boxOn]}>
              {on && <Check size={16} strokeWidth={3} color={colors.onInk} />}
            </View>
          </Pressable>
        );
      })}
      {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
      {!!people?.length && (
        <Button track="invite_guests_send"
          label={chosen.length > 1 ? `Send ${chosen.length} invites` : 'Send invite'}
          onPress={send}
          loading={sending}
          disabled={chosen.length === 0}
          style={styles.send}
        />
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { gap: 4 },
    note: { fontSize: 13, color: colors.muted },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: touchTarget, paddingVertical: 8 },
    pressed: { opacity: 0.7 },
    name: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 14.5, fontWeight: semibold, color: colors.text },
    box: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    error: { color: colors.danger, fontSize: typeSize.supporting, marginTop: 8 },
    send: { marginTop: 14 },
  });
