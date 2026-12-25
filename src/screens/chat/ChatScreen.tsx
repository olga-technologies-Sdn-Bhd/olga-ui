import { nearbyInbox } from '../../nearby/types';
import { useNearby } from '../../context/NearbyContext';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { coreApi } from '../../api/core';
import { Search, X } from 'lucide-react-native';
import { StyleSheet, Text, TextInput, View } from 'react-native';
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
  { key: 'commits', label: 'Commits' },
];

// The Chat tab: Commits (requests to meet) and Chats (connected members).
// Same header and tabs as Events.
export function ChatScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const topInset = useTopInset();
  const { name } = useAuth();
  const { pending: invitations, hasMore } = useInvitations();
  const [tab, setTab] = useState<ChatTabKey>(route.params?.tab ?? (invitations.length ? 'commits' : 'chats'));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');

  // Commits waiting for an answer, for the badge on the Commits tab.
  const { requests } = useNearby();
  const [incomingIds, setIncoming] = useState<{ request_id: string; nearby_id?: string | null }[]>([]);
  const { nearby, showServer } = nearbyInbox(requests);
  const incoming = nearby.length + incomingIds.filter(showServer).length;
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const read = () =>
        coreApi
          .getIncomingCommits()
          .then((all) => {
            if (!live) return;
            setIncoming(all.filter(c => new Date(c.expires_at).getTime() > Date.now())
              .map(({ request_id, nearby_id }) => ({ request_id, nearby_id })));
          })
          .catch(() => {});
      read();
      const timer = setInterval(read, 20000);
      return () => {
        live = false;
        clearInterval(timer);
      };
    }, [])
  );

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
          <Pressable track="chat_search"
            onPress={() => {
              setSearching((v) => !v);
              setQuery('');
              setTab('chats');
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={searching ? 'Close search' : 'Search chats'}
            style={styles.icon}
          >
            {searching ? <X size={22} color={colors.text} /> : <Search size={22} color={colors.text} />}
          </Pressable>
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
            const inviteCount = key === 'commits' ? invitations.length + incoming : 0;
            return (
              <Pressable track={`chat_tab_${key}`}
                key={key}
                style={styles.tab}
                onPress={() => setTab(key)}
                accessibilityRole="tab"
                accessibilityLabel={inviteCount ? `Commits, ${hasMore ? 'at least ' : ''}${inviteCount} waiting` : label}
                accessibilityState={{ selected: active }}
              >
                <View style={styles.tabLabel}>
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
                  {inviteCount > 0 && (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{inviteCount > 99 ? '99+' : String(inviteCount) + (hasMore ? '+' : '')}</Text>
                    </View>
                  )}
                </View>
              </Pressable>
            );
          })}
          <SlidingUnderline count={TABS.length} index={TABS.findIndex((t) => t.key === tab)} lineWidth={56} color={colors.selected} />
        </View>
      </View>

      {searching && tab !== 'commits' && (
        <View style={styles.searchBox}>
          <Search size={16} color={colors.muted} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search chats"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            returnKeyType="search"
            accessibilityLabel="Search chats"
          />
        </View>
      )}
      {tab === 'commits' ? <CommitsPanel /> : <ChatsPanel query={searching ? query : ''} />}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    top: { backgroundColor: colors.bg, borderBottomWidth: 1, borderBottomColor: colors.line },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
    icon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 8, paddingHorizontal: 12, height: 38, borderRadius: 19, backgroundColor: colors.accentFill },
    searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: typeSize.title, fontWeight: semibold, color: colors.text },
    tabs: { flexDirection: 'row', marginTop: 10 },
    tab: { flex: 1, alignItems: 'center', paddingTop: 10, minHeight: touchTarget },
    tabLabel: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
    tabText: { fontSize: 15, color: colors.muted, paddingBottom: 12 },
    badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: -1 },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 11.5, fontWeight: semibold, color: colors.onBrand },
    tabTextActive: { fontFamily: fonts.bodyBold, fontWeight: semibold, color: colors.text },
  });
