import { Children, ComponentRef, isValidElement, useCallback, useMemo, useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StatusBar, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import { BackHeader } from './BackHeader';
import { hiddenRefreshIndicatorProps, OlgaRefreshIndicator } from './OlgaRefreshIndicator';
import { TopGlow } from './TopGlow';
import { useKeyboardReveal } from '../utils/useKeyboardReveal';

type Props = {
  children: React.ReactNode;
  scroll?: boolean;
  style?: ViewStyle;
  // Extra content padding/layout, e.g. a chat screen with a pinned composer.
  contentStyle?: StyleProp<ViewStyle>;
  // Optional decorative layer behind the content.
  background?: React.ReactNode;
  // Opt in where the surface benefits from a warm top glow.
  glow?: boolean;
  // Pull-to-refresh (scrolling screens only).
  onRefresh?: () => Promise<void>;
  // Pinned above the scrolling content (scrolling screens only); gets the
  // scroll position (0 at the top) to animate with, e.g. GoLiveTop.
  renderHeader?: (scrollY: Animated.Value) => React.ReactNode;
  // A header that stays put above the scrolling content (a tab's title row).
  header?: React.ReactNode;
};

// Android targets edge-to-edge display (OS-enforced on API 35+), so the app
// must account for the status bar inset itself rather than relying on the
// window to do it. useSafeAreaInsets() can lag/report 0 briefly, so it's
// combined with StatusBar.currentHeight (a synchronous OS value) as a floor.
export function useTopInset() {
  const insets = useSafeAreaInsets();
  const androidFallback = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0;
  return Math.max(insets.top, androidFallback);
}

// The APIs can take up to a minute to answer after idling (cold start). The
// pull-to-refresh spinner stops after this long; the request carries on and
// the screen updates when the data arrives.
const REFRESH_SPINNER_MAX_MS = 10000;

export const TAB_BAR_HEIGHT = 66;

export function useTabContentBottom() {
  const { bottom } = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + Math.max(bottom, 8) + 24;
}

export function usePullToRefresh(onRefresh?: () => Promise<void>) {
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);
  const handleRefresh = useCallback(async () => {
    if (!onRefresh) return;
    const run = ++latest.current;
    const stop = () => {
      if (latest.current === run) setRefreshing(false);
    };
    setRefreshing(true);
    const timer = setTimeout(stop, REFRESH_SPINNER_MAX_MS);
    try {
      await onRefresh();
    } finally {
      clearTimeout(timer);
      stop();
    }
  }, [onRefresh]);
  return { refreshing, handleRefresh };
}

export function Screen({ children, scroll = true, style, contentStyle, background, glow = false, onRefresh, renderHeader, header }: Props) {
  const { refreshing, handleRefresh } = usePullToRefresh(onRefresh);
  const topInset = useTopInset();
  const paddingBottom = useTabContentBottom();
  const scrollY = useRef(new Animated.Value(0)).current;
  // Scrolls the field being typed in above the keyboard.
  const keyboard = useKeyboardReveal<ComponentRef<typeof ScrollView>>();
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true, listener: keyboard.onScroll }),
    [scrollY, keyboard.onScroll]
  );
  // The pinned header's height; the content starts under it.
  const [headerHeight, setHeaderHeight] = useState(0);
  const pinned = Boolean(renderHeader && scroll);
  // A screen that starts with a BackHeader keeps it (and the back arrow) in
  // place while the page scrolls; a hairline shows once content passes under.
  const kids = Children.toArray(children);
  const leading = isValidElement(kids[0]) && kids[0].type === BackHeader ? kids[0] : null;
  const fixed = scroll && !pinned ? (header ?? leading) : null;
  const scrolled = useRef(false);
  const [under, setUnder] = useState(false);
  const onPlainScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number } } }) => {
    const now = e.nativeEvent.contentOffset.y > 2;
    if (now !== scrolled.current) {
      scrolled.current = now;
      setUnder(now);
    }
  }, []);
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        flex: { flex: 1 },
        page: { flex: 1, backgroundColor: colors.bg },
        container: { flex: 1, backgroundColor: 'transparent' },
        content: { paddingHorizontal: 20, gap: 16 },
        // Pinned over the content (its own background fades in as the page scrolls).
        header: { position: 'absolute', top: 0, left: 0, right: 0 },
        fixed: { paddingHorizontal: 20, paddingBottom: 4, backgroundColor: colors.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'transparent' },
        fixedUnder: { borderBottomColor: colors.line },
      }),
    [colors]
  );
  const content = [styles.content, { paddingTop: fixed ? 8 : 12 + topInset + (pinned ? headerHeight + 12 : 0), paddingBottom }, contentStyle];
  const containerStyle = [styles.container, style];

  const body = pinned ? (
    <Animated.ScrollView
      ref={keyboard.scrollRef as never}
      style={containerStyle}
      contentContainerStyle={content}
      keyboardShouldPersistTaps="handled"
      onScroll={onScroll}
      scrollEventThrottle={16}
      refreshControl={
        onRefresh ? <RefreshControl {...hiddenRefreshIndicatorProps} refreshing={refreshing} onRefresh={handleRefresh} progressViewOffset={topInset + headerHeight} /> : undefined
      }
    >
      {children}
    </Animated.ScrollView>
  ) : scroll ? (
    <>
      {fixed && <View style={[styles.fixed, { paddingTop: 12 + topInset }, under && styles.fixedUnder]}>{fixed}</View>}
      <ScrollView
        ref={keyboard.scrollRef}
        style={containerStyle}
        contentContainerStyle={content}
        keyboardShouldPersistTaps="handled"
        onScroll={(e) => {
          keyboard.onScroll(e);
          if (fixed) onPlainScroll(e);
        }}
        scrollEventThrottle={32}
        refreshControl={onRefresh ? <RefreshControl {...hiddenRefreshIndicatorProps} refreshing={refreshing} onRefresh={handleRefresh} /> : undefined}
      >
        {fixed && !header ? kids.slice(1) : children}
      </ScrollView>
    </>
  ) : (
    <View style={[containerStyle, content]}>{children}</View>
  );

  return (
    <View style={styles.page}>
      {background ?? (glow ? <TopGlow height={300} /> : null)}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'android' ? topInset : 0}
      >
        {body}
        {scroll && onRefresh && <OlgaRefreshIndicator refreshing={refreshing} top={topInset + (pinned ? headerHeight + 12 : 0)} />}
      </KeyboardAvoidingView>
      {pinned && (
        <View
          style={[styles.header, { paddingTop: 12 + topInset }]}
          onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height - 12 - topInset)}
          pointerEvents="box-none"
        >
          {renderHeader!(scrollY)}
        </View>
      )}
    </View>
  );
}
