import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Check, ChevronRight, Clock } from 'lucide-react-native';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { Button } from '../../components/Button';
import { Pressable } from '../../components/Pressable';
import { Screen } from '../../components/Screen';
import { ChatStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { WHEN_LABELS, whereLabel } from '../../utils/commitText';
import { getInitials } from '../../utils/initials';

type Props = NativeStackScreenProps<ChatStackParamList, 'Meetup'>;

// "Commit accepted" (prototype): both names are visible now, the agreed plan,
// and straight into the chat.
export function MeetupScreen({ route, navigation }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { memberId, name, headline, where, when, eventName, picker, score, conversationId, justAccepted } = route.params;
  const who = name || 'your connection';
  const first = (name ?? '').split(/\s+/)[0] || who;
  const hint =
    where !== 'THEIR_CHOICE'
      ? 'Head there at the agreed time.'
      : picker === 'you'
        ? 'You pick the spot. Look out for each other in the room.'
        : picker === 'them'
          ? `${first} picks the spot. Look out for each other in the room.`
          : 'Agree on a spot and look out for each other in the room.';
  const openChat = () =>
    conversationId ? navigation.replace('Conversation', { conversationId, memberId }) : navigation.navigate('Conversation', { memberId });

  return (
    <Screen contentStyle={styles.page}>
      <BackHeader onBack={() => navigation.goBack()} />
      <View style={styles.hero}>
        <View style={styles.tick}>
          <Check size={30} color={colors.positive} strokeWidth={2.8} />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {justAccepted ? 'Commit accepted' : `You're meeting ${first}`}
        </Text>
        <Text style={styles.sub}>You can now see each other.</Text>
        {!!eventName && <Text style={styles.event}>{eventName}</Text>}
      </View>

      <Pressable
        track="meetup_member_profile"
        onPress={() => memberId && navigation.navigate('MemberProfile', { memberId, name, headline, score })}
        disabled={!memberId}
        accessibilityRole="button"
        accessibilityHint="Opens their profile"
        style={({ pressed }) => [styles.person, pressed && styles.pressed]}
      >
        <View style={styles.ring}>
          <Avatar initials={name ? getInitials(name) : '?'} size="lg" memberId={memberId} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.name}>{who}</Text>
          {!!headline && <Text style={styles.headline}>{headline}</Text>}
          {typeof score === 'number' && <Text style={styles.relevant}>{Math.round(score * 100)}% relevant</Text>}
          {!!memberId && <Text style={styles.profileLink}>View full profile</Text>}
        </View>
        {!!memberId && <ChevronRight size={20} color={colors.muted} />}
      </Pressable>

      <View style={styles.plan}>
        <View style={styles.planRow}>
          <Clock size={15} color={colors.text} strokeWidth={2.2} />
          <Text style={styles.planText}>
            {WHEN_LABELS[when] ?? when} · {whereLabel(where)}
          </Text>
        </View>
        <Text style={styles.planHint}>{hint}</Text>
      </View>

      <Button track="meetup_start_chat" label="Start chat" variant="charcoal" onPress={openChat} style={styles.chat} />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { gap: 0 },
    flex: { flex: 1, gap: 1 },
    chat: { marginTop: 16 },
    pressed: { opacity: 0.6 },
    hero: { alignItems: 'center', marginTop: 8, marginBottom: 20 },
    tick: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.positiveSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
    title: { fontFamily: fonts.headingBold, fontSize: 22, fontWeight: semibold, color: colors.text, letterSpacing: -0.3, textAlign: 'center' },
    sub: { fontSize: 14, color: colors.muted, marginTop: 4, textAlign: 'center' },
    event: { fontSize: 12, color: colors.muted, marginTop: 2, textAlign: 'center' },
    person: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.line },
    ring: { borderRadius: 34, borderWidth: 2.5, borderColor: colors.positive, padding: 2 },
    name: { fontFamily: fonts.bodyBold, fontSize: 17, fontWeight: semibold, color: colors.text },
    headline: { fontSize: 13.5, lineHeight: 18, color: colors.muted },
    profileLink: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0', marginTop: 4 },
    relevant: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: colors.positive, marginTop: 2 },
    plan: { marginTop: 10, padding: 14, borderRadius: 16, backgroundColor: colors.accentFill, gap: 4 },
    planRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    planText: { fontFamily: fonts.bodyBold, fontSize: 15, fontWeight: semibold, color: colors.text },
    planHint: { fontSize: 13.5, lineHeight: 19, color: colors.muted },
  });
