import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { Avatar } from '../../components/Avatar';
import { SlidingUnderline } from '../../components/SlidingUnderline';
import { useTopInset } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { useInvitations } from '../../context/InvitationsContext';
import { ChatStackParamList, ChatTabKey } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, touchTarget, typeSize } from '../../theme/typography';
import { ChatsPanel } from './ChatsPanel';
import { CommitsPanel } from './CommitsPanel';

type Props = NativeStackScreenProps<ChatStackParamList, 'ChatHome'>;

const TABS: { key: ChatTabKey; label: string }[] = [
  { key: 'chats', label: 'Messages' },
  { key: 'commits', label: 'Requests' },
];

// The Chat tab: Commits (requests to meet) and Chats (connected members).
// Same header and tabs as Events.
export function ChatScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const { name } = useAuth();
  const { pending: invitations } = useInvitations();
  const [tab, setTab] = useState<ChatTabKey>(route.params?.tab ?? (invitations.length ? 'commits' : 'chats'));

  // Opened with a tab (e.g. from a notification): show it.
  const asked = route.params?.tab;
  useEffect(() => {
    if (!asked) return;
    setTab(asked);
    navigation.setParams({ tab: undefined });
  }, [asked, navigation]);

  return (
    <View style={styles.container}>
      <View style={[styles.top, { paddingTop: 12 + topInset }]}>
        <View style={styles.header}>
          <Text style={styles.title}>Chat</Text>
          <Pressable track="your_account"
            onPress={() => navigation.getParent()?.navigate('HomeTab', { screen: 'Profile' })}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Your account"
          >
            <Avatar own initials={(name ?? '?').slice(0, 1).toUpperCase()} size="sm" dark />
          </Pressable>
        </View>
        <View style={styles.tabs}>
          {TABS.map(({ key, label }) => {
            const active = tab === key;
            const inviteCount = key === 'commits' ? invitations.length : 0;
            return (
              <Pressable track={`chat_tab_${key}`}
                key={key}
                style={styles.tab}
                onPress={() => setTab(key)}
                accessibilityRole="tab"
                accessibilityLabel={inviteCount ? `Requests, ${inviteCount} ${inviteCount === 1 ? 'invitation' : 'invitations'}` : label}
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}{inviteCount ? ` · ${inviteCount}` : ''}</Text>
              </Pressable>
            );
          })}
          <SlidingUnderline count={TABS.length} index={TABS.findIndex((t) => t.key === tab)} lineWidth={76} color={colors.selected} />
        </View>
      </View>

      {tab === 'commits' ? <CommitsPanel /> : <ChatsPanel />}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    top: { backgroundColor: colors.bg, borderBottomWidth: 1, borderBottomColor: colors.line },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    tabs: { flexDirection: 'row', marginTop: 10 },
    tab: { flex: 1, alignItems: 'center', paddingTop: 10, minHeight: touchTarget },
    tabText: { fontSize: 14, color: colors.muted, paddingBottom: 10 },
    tabTextActive: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
  });
