import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { coreApi } from '../api/core';
import type { IncomingCommit } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { navigationRef } from '../navigation/navigationRef';
import { fonts, semibold } from '../theme/typography';
import { haptics } from '../utils/haptics';
import { Pressable } from './Pressable';
import { Silhouette } from './Silhouette';

const EVERY_MS = 15 * 1000;
const SHOW_MS = 6000;

// The prototype's drop-down notice: "2 people sent you a Commit · Review",
// over any screen, when new Commits arrive. There's no push for Commits yet,
// so it looks every 15 s while the app is open.
export function CommitToast() {
  const { memberId } = useAuth();
  const styles = useMemo(() => makeStyles(), []);
  const insets = useSafeAreaInsets();
  const [fresh, setFresh] = useState<IncomingCommit[]>([]);
  const seen = useRef(new Set<string>());
  const slide = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    Animated.timing(slide, { toValue: 0, duration: 220, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => setFresh([]));
  }, [slide]);

  const show = useCallback(
    (list: IncomingCommit[]) => {
      setFresh(list);
      haptics.tick();
      Animated.spring(slide, { toValue: 1, useNativeDriver: true, bounciness: 6, speed: 14 }).start();
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(hide, SHOW_MS);
    },
    [slide, hide]
  );

  useEffect(() => {
    seen.current = new Set();
    if (!memberId) return;
    let live = true;
    // Requests already waiting when the app opens show only as the Requests
    // badge: the toast is for ones that arrive while the member is using it.
    let baseline = true;
    const look = async () => {
      if (AppState.currentState !== 'active') return;
      try {
        const all = await coreApi.getIncomingCommits();
        const now = Date.now();
        const open = (Array.isArray(all) ? all : []).filter((c) => new Date(c.expires_at).getTime() > now);
        if (baseline) {
          open.forEach((c) => seen.current.add(c.request_id));
          baseline = false;
          return;
        }
        // Only on Go Live and Network, where meeting people happens. New
        // requests wait (unshown) until the member is on one of those.
        if (!['GoLiveTab', 'NetworkTab'].includes(focusedTab() ?? '')) return;
        const unseen = open.filter((c) => !seen.current.has(c.request_id));
        unseen.forEach((c) => seen.current.add(c.request_id));
        if (live && unseen.length) show(unseen);
      } catch {
        // Quiet: the next look tries again.
      }
    };
    look();
    const timer = setInterval(look, EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [memberId, show]);

  if (!fresh.length) return null;
  const one = fresh.length === 1 ? fresh[0] : null;
  const text = one ? `${one.sender.headline || 'Someone here'} sent you a Commit` : `${fresh.length} people sent you a Commit`;
  const review = () => {
    hide();
    if (navigationRef.isReady()) navigationRef.navigate('ChatTab', { screen: 'ChatHome', params: { tab: 'commits' }, initial: false });
  };

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        { top: insets.top + 6, opacity: slide, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [-90, 0] }) }] },
      ]}
    >
      <Pressable track="commit_toast_review" onPress={review} accessibilityRole="button" accessibilityLiveRegion="polite" style={({ pressed }) => [styles.toast, pressed && styles.pressed]}>
        <View style={styles.faces}>
          {fresh.slice(0, 2).map((c, i) => (
            <View key={c.request_id} style={[styles.face, i > 0 && styles.faceNext]}>
              <Silhouette size="sm" />
            </View>
          ))}
        </View>
        <Text style={styles.text}>{text}</Text>
        <Text style={styles.review}>Review</Text>
      </Pressable>
    </Animated.View>
  );
}

// Always dark, like a system notice, in every theme.
const makeStyles = () =>
  StyleSheet.create({
    wrap: { position: 'absolute', left: 12, right: 12, zIndex: 1000, elevation: 20 },
    toast: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 8,
      paddingLeft: 8,
      paddingRight: 14,
      borderRadius: 18,
      backgroundColor: '#0F1419',
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
    },
    pressed: { opacity: 0.85 },
    faces: { flexDirection: 'row' },
    face: { borderRadius: 18, borderWidth: 2, borderColor: '#0F1419' },
    faceNext: { marginLeft: -12 },
    text: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 13, lineHeight: 17, fontWeight: semibold, color: '#FFFFFF' },
    review: { fontFamily: fonts.bodyBold, fontSize: 13, fontWeight: semibold, color: '#1D9BF0' },
  });

// The bottom tab the member is on, e.g. 'GoLiveTab'.
function focusedTab(): string | undefined {
  if (!navigationRef.isReady()) return undefined;
  let state = navigationRef.getRootState() as { index?: number; routes: { name: string; state?: unknown }[] } | undefined;
  while (state) {
    const route = state.routes[state.index ?? 0];
    if (!route) return undefined;
    if (route.name.endsWith('Tab')) return route.name;
    state = route.state as typeof state;
  }
  return undefined;
}
