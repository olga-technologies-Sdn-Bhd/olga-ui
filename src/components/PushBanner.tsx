import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { navigationRef } from '../navigation/navigationRef';
import { openPush } from '../push/openPush';
import { ForegroundPush, onForegroundPush } from '../push/push';
import { claimChatAlert } from '../push/chatAlerts';
import { useAuth } from '../context/AuthContext';
import { fonts, semibold } from '../theme/typography';
import { haptics } from '../utils/haptics';
import { Pressable } from './Pressable';

const SHOW_MS = 5000;

// A push that arrives while the app is open, as a drop-down banner over any
// screen (the phone shows nothing then). Not for what the member is already
// looking at: the open chat, the chat list, or a Commit the Commit banner shows.
export function PushBanner() {
  const { memberId } = useAuth();
  const styles = useMemo(() => makeStyles(), []);
  const insets = useSafeAreaInsets();
  const [push, setPush] = useState<ForegroundPush | null>(null);
  const slide = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    Animated.timing(slide, { toValue: 0, duration: 220, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => setPush(null));
  }, [slide]);

  useEffect(
    () =>
      onForegroundPush((next) => {
        if (!next.title) return;
        if (next.data.type === 'chat_message' && next.data.message_id && !claimChatAlert(memberId, next.data.message_id)) return;
        if (alreadyOnScreen(next)) return;
        setPush(next);
        haptics.tick();
        Animated.spring(slide, { toValue: 1, useNativeDriver: true, bounciness: 6, speed: 14 }).start();
        if (hideTimer.current) clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(hide, SHOW_MS);
      }),
    [slide, hide, memberId]
  );

  if (!push) return null;
  const open = () => {
    hide();
    openPush(push.data);
  };

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        { top: insets.top + 6, opacity: slide, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [-90, 0] }) }] },
      ]}
    >
      <Pressable track="push_banner_open" onPress={open} accessibilityRole="button" accessibilityLiveRegion="polite" style={({ pressed }) => [styles.banner, pressed && styles.pressed]}>
        <View style={styles.texts}>
          <Text style={styles.title}>{push.title}</Text>
          {!!push.body && <Text style={styles.body}>{push.body}</Text>}
        </View>
        <Text style={styles.view}>View</Text>
      </Pressable>
    </Animated.View>
  );
}

function alreadyOnScreen({ data }: ForegroundPush): boolean {
  if (!navigationRef.isReady()) return false;
  const route = navigationRef.getCurrentRoute();
  const params = (route?.params ?? {}) as { conversationId?: string; eventId?: string };
  switch (data.type) {
    case 'chat_message':
      // The chat list and the open chat already update live.
      return route?.name === 'ChatHome' || (route?.name === 'Conversation' && params.conversationId === data.conversation_id);
    case 'connection_request':
      // The Commit banner covers Go Live and Network; Chat > Commits lists it live.
      return ['GoLive', 'NearbyPeople', 'LiveMatches', 'Sci', 'ChatHome'].includes(route?.name ?? '');
    case 'match':
      // Go Live shows new matches itself.
      return ['GoLive', 'LiveMatches', 'NearbyPeople', 'AnywhereMatches'].includes(route?.name ?? '');
    case 'meeting_confirm':
      return route?.name === 'Updates' || route?.name === 'Home';
    default:
      return route?.name === 'EventDetail' && !!data.event_id && params.eventId === data.event_id;
  }
}

// Dark like a system notice in every theme, matching the Commit banner.
const makeStyles = () =>
  StyleSheet.create({
    wrap: { position: 'absolute', left: 12, right: 12, zIndex: 1000, elevation: 20 },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 18,
      backgroundColor: '#0F1419',
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
    },
    pressed: { opacity: 0.85 },
    texts: { flex: 1 },
    title: { fontFamily: fonts.bodyBold, fontSize: 13.5, lineHeight: 18, fontWeight: semibold, color: '#FFFFFF' },
    body: { fontSize: 13, lineHeight: 17, color: '#C9D1D9', marginTop: 1 },
    view: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
  });
