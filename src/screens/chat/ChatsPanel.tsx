import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { BellOff } from 'lucide-react-native';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { ApiError } from '../../api/client';
import { coreApi } from '../../api/core';
import type { Conversation } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Pill } from '../../components/Pill';
import { Screen } from '../../components/Screen';
import { CHAT_INBOX_POLL_MS } from '../../config/env';
import { useAuth } from '../../context/AuthContext';
import { useNearby } from '../../context/NearbyContext';
import { useOfflineChat } from '../../context/OfflineChatContext';
import { useChatEvents } from '../../context/ChatRealtimeContext';
import { markDelivered } from '../../chat/receipts';
import { isOffensive } from '../../chat/moderation';
import { ChatStackParamList } from '../../navigation/types';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold, typeSize } from '../../theme/typography';
import { formatChatListTime } from '../../utils/chatTime';
import { getInitials } from '../../utils/initials';
import { usePollWhileFocused } from '../../utils/usePollWhileFocused';
import { attachmentPreview } from '../../chat/attachments';

export const FALLBACK_NAME = 'OL-GA member';

const byActivity = (a: Conversation, b: Conversation) => b.last_activity_at.localeCompare(a.last_activity_at);

function preview(conversation: Conversation, myId: string | null) {
  const last = conversation.last_message;
  if (!last) return 'Say hello 👋';
  if (last.deleted_at) return 'This message was deleted';
  if (last.sender_member_id !== myId && isOffensive(last.body ?? '')) return 'Message hidden';
  const text = last.attachment ? attachmentPreview(last.attachment) : last.body ?? '';
  return `${last.sender_member_id === myId ? 'You: ' : ''}${text}`;
}

export function ChatsPanel({ query = '' }: { query?: string }) {
  const q = query.trim().toLowerCase();
  const hit = (...texts: (string | undefined)[]) => !q || texts.some((t) => t?.toLowerCase().includes(q));
  const navigation = useNavigation<NativeStackNavigationProp<ChatStackParamList>>();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { memberId: myId } = useAuth();
  const myIdRef = useRef(myId);
  myIdRef.current = myId;
  const isFocused = useIsFocused();
  const chat = useOfflineChat();
  const { inRange, online } = useNearby();
  const [items, setItems] = useState<Conversation[] | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pages beyond the first that have been loaded; a refresh keeps them.
  const loadedMore = useRef(false);

  // First page. A refresh merges it in (newest activity first) so pages
  // loaded with "Load more" stay put.
  const refresh = useCallback(async () => {
    try {
      const page = await coreApi.listConversations();
      setError(null);
      // Their newest message reached this phone: "delivered" for them.
      page.items.forEach((c) => {
        const last = c.last_message;
        if (last && last.sender_member_id !== myIdRef.current && !last.deleted_at) markDelivered(last.message_id);
      });
      setItems((current) => {
        if (!current || !loadedMore.current) return page.items;
        const fresh = new Map(page.items.map((c) => [c.conversation_id, c]));
        const rest = current.filter((c) => !fresh.has(c.conversation_id));
        return [...page.items, ...rest].sort(byActivity);
      });
      if (!loadedMore.current) {
        setCursor(page.next_cursor);
        setHasMore(page.has_more);
      }
    } catch (e) {
      if (__DEV__) console.warn(`Conversations load failed (${e instanceof ApiError ? e.code : 'unknown'})`);
      setError(
        e instanceof ApiError && e.status > 0
          ? "Couldn't load your chats. Pull down to try again."
          : 'No connection. Pull down to try again.'
      );
    }
  }, []);

  usePollWhileFocused(refresh, CHAT_INBOX_POLL_MS);
  // Realtime: any chat change (or a reconnect) can move unread counts and
  // last messages.
  useChatEvents(() => {
    if (isFocused) refresh();
  });

  // Back online: unread counts and last messages may be stale.
  useEffect(() => {
    if (online) refresh();
  }, [online, refresh]);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await coreApi.listConversations(cursor);
      loadedMore.current = true;
      setItems((current) => {
        const seen = new Set((current ?? []).map((c) => c.conversation_id));
        return [...(current ?? []), ...page.items.filter((c) => !seen.has(c.conversation_id))];
      });
      setCursor(page.next_cursor);
      setHasMore(page.has_more);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONVERSATION_CURSOR_INVALID') {
        // Cursor no longer valid: start paging again from the top.
        loadedMore.current = false;
        setItems(null);
        await refresh();
      } else {
        setError("Couldn't load more conversations. Try again.");
      }
    } finally {
      setLoadingMore(false);
    }
  }

  async function handlePullRefresh() {
    loadedMore.current = false;
    await refresh();
  }

  return (
    <Screen glow={false} onRefresh={handlePullRefresh} contentStyle={styles.panel}>
      {/* No internet isn't an error here: chats on the phone still work. */}
      {error && !error.startsWith('No connection') && <Text style={styles.error}>{error}</Text>}
      {items === null && !error && <OlgaSpinner color={colors.brand} style={styles.loading} />}
      <View style={styles.list}>
        {/* People reached only over Bluetooth (no Ol-ga conversation listed yet). */}
        {(() => {
          const listed = new Set((items ?? []).map((c) => c.member_id));
          return chat.peers
            .filter((p) => !listed.has(p.memberId) && hit(p.name, p.headline))
            .map((p) => {
              const last = chat.messagesWith(p.memberId).slice(-1)[0];
              return (
                <ChatRow
                  key={p.memberId}
                  memberId={p.memberId}
                  name={p.name || FALLBACK_NAME}
                  initials={p.name ? getInitials(p.name) : p.initials ?? '?'}
                  time={last ? formatChatListTime(last.sentAt) : undefined}
                  preview={
                    last
                      ? last.from === 'them' && isOffensive(last.body)
                        ? 'Message hidden'
                        : `${last.from === 'me' ? 'You: ' : ''}${last.body}`
                      : p.conversationId
                        ? 'Say hello 👋'
                        : 'Connected nearby. Say hello 👋'
                  }
                  nearby={Boolean(inRange[p.memberId])}
                  onPress={() =>
                    navigation.navigate('Conversation', p.conversationId ? { conversationId: p.conversationId, memberId: p.memberId } : { memberId: p.memberId })
                  }
                  styles={styles}
                  colors={colors}
                />
              );
            });
        })()}

        {items?.filter((c) => hit(c.display_name, c.headline, c.last_message?.body)).map((c) => (
          <ChatRow
            key={c.conversation_id}
            memberId={c.member_id}
            name={c.display_name || FALLBACK_NAME}
            initials={c.display_name ? getInitials(c.display_name) : '?'}
            time={formatChatListTime(c.last_activity_at)}
            preview={preview(c, myId)}
            unread={c.unread_count}
            muted={Boolean(c.muted_until)}
            nearby={Boolean(inRange[c.member_id])}
            onPress={() => navigation.navigate('Conversation', { conversationId: c.conversation_id, memberId: c.member_id })}
            styles={styles}
            colors={colors}
          />
        ))}
      </View>

      {!!q && items && !items.some((c) => hit(c.display_name, c.headline, c.last_message?.body)) && (
        <Text style={styles.sub}>No chats match “{query.trim()}”.</Text>
      )}
      {items?.length === 0 && chat.peers.length === 0 && (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No chats yet</Text>
          <Text style={styles.sub}>Your chats appear here after a request is accepted.</Text>
        </View>
      )}

      {hasMore && <Button track="load_more" label="Load more" variant="secondary" small loading={loadingMore} onPress={loadMore} />}
    </Screen>
  );
}

// One chat in the list: avatar, name and time on top, the
// last message and an unread count below, hairline divider after the avatar.
function ChatRow({
  memberId,
  name,
  initials,
  time,
  preview: text,
  unread = 0,
  muted,
  nearby,
  onPress,
  styles,
  colors,
}: {
  memberId?: string;
  name: string;
  initials: string;
  time?: string;
  preview: string;
  unread?: number;
  muted?: boolean;
  nearby?: boolean;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  colors: ThemeColors;
}) {
  const hasUnread = unread > 0;
  return (
    <Pressable track="chat_open"
      onPress={onPress}
      android_ripple={{ color: colors.accentFill }}
      style={({ pressed }) => [styles.row, pressed && Platform.OS === 'ios' && styles.rowPressed]}
      accessibilityRole="button"
      accessibilityLabel={`${name}${hasUnread ? `, ${unread} unread` : ''}`}
    >
      <Avatar initials={initials} size="md" memberId={memberId} />
      <View style={styles.rowBody}>
        <View style={styles.line}>
          <Text style={styles.name}>
            {name}
          </Text>
          {!!time && <Text style={[styles.time, hasUnread && styles.timeUnread]}>{time}</Text>}
        </View>
        <View style={styles.line}>
          <Text style={[styles.preview, hasUnread && styles.previewUnread]}>
            {text}
          </Text>
          <View style={styles.marks}>
            {nearby && <Pill label="Nearby" tone="positive" />}
            {muted && <BellOff size={15} color={colors.muted} accessibilityLabel="Muted" />}
            {hasUnread && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
              </View>
            )}
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    panel: { paddingTop: 4 },
    sub: { fontSize: 14, lineHeight: 20, color: colors.muted },
    error: { fontSize: 14, color: colors.danger },
    loading: { marginTop: 24 },
    // Edge to edge, like a chat list.
    list: { marginHorizontal: -20, backgroundColor: colors.surface },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16 },
    rowPressed: { backgroundColor: colors.accentFill },
    // The divider starts after the avatar.
    // No dividers: the rows' spacing separates them.
    rowBody: { flex: 1, gap: 1, paddingVertical: 10, paddingRight: 16 },
    line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    // A medium-weight name, not heavy bold.
    name: { flex: 1, fontFamily: fonts.bodyRegular, fontSize: typeSize.body, fontWeight: semibold, color: colors.text },
    time: { fontSize: typeSize.caption, lineHeight: 16, color: colors.muted },
    timeUnread: { color: colors.accent, fontWeight: semibold },
    preview: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.muted },
    previewUnread: { color: colors.text, fontWeight: semibold },
    marks: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    badge: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 5,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: colors.onBrand, fontSize: 11, lineHeight: 14, fontWeight: semibold },
    empty: { alignItems: 'center', gap: 6, paddingVertical: 40 },
    emptyTitle: { fontFamily: fonts.headingBold, fontSize: 16, fontWeight: semibold, color: colors.text },
  });
