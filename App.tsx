import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { useEffect, useMemo } from 'react';
import { StatusBar, Text, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { warmUpApis } from './src/api/warmup';
import { DialogHost } from './src/components/DialogHost';
import { CommitToast } from './src/components/CommitToast';
import { PushBanner } from './src/components/PushBanner';
import { ErrorBoundary } from './src/errors/ErrorBoundary';
import { markAppShown } from './src/errors/unexpectedError';
import { flushEventLinks, startEventLinks } from './src/navigation/eventLinks';
import { flushInviteLinks, startInviteLinks } from './src/navigation/inviteLinks';
import { flushCheckInLinks, startCheckInLinks } from './src/navigation/checkInLinks';
import { AuthProvider } from './src/context/AuthContext';
import { EventsProvider } from './src/context/EventsContext';
import { LiveProvider } from './src/context/LiveContext';
import { NearbyProvider } from './src/context/NearbyContext';
import { OfflineChatProvider } from './src/context/OfflineChatContext';
import { ChatRealtimeProvider } from './src/context/ChatRealtimeContext';
import { PrefsProvider } from './src/context/PrefsContext';
import { trackScreen } from './src/analytics/analytics';
import { navigationRef } from './src/navigation/navigationRef';
import { trackTabOrigin } from './src/navigation/returnToTab';
import { RootNavigator } from './src/navigation/RootNavigator';
import { startPushTaps } from './src/push/push';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { fonts } from './src/theme/typography';

// App-wide body font (the system typeface) so plain copy needs no explicit
// fontFamily — screens only set one explicitly for headings, scores and
// small uppercase labels.
(Text as any).defaultProps = { ...(Text as any).defaultProps, style: [{ fontFamily: fonts.bodyRegular }, (Text as any).defaultProps?.style] };
(TextInput as any).defaultProps = { ...(TextInput as any).defaultProps, style: [{ fontFamily: fonts.bodyRegular }, (TextInput as any).defaultProps?.style] };

// Status bar and navigator background follow the in-app theme, not the OS one,
// so screen transitions don't flash the wrong background.
function ThemedApp() {
  // Wake the dev APIs (cold start) while the user is still signing in.
  useEffect(() => {
    markAppShown();
    warmUpApis();
    // Event links (QR codes, shares) can open the app before sign-in.
    startEventLinks();
    startInviteLinks();
    // So can a venue's check-in QR, scanned with the phone's camera.
    startCheckInLinks();
    // A tapped notification can open the app too.
    startPushTaps();
  }, []);
  const { scheme, colors } = useTheme();
  const navTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: { ...base.colors, background: colors.bg, card: colors.surface, border: colors.line, text: colors.text },
    };
  }, [scheme, colors]);

  return (
    <>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <AuthProvider>
        <PrefsProvider>
          <EventsProvider>
            <LiveProvider>
              <NearbyProvider>
                <OfflineChatProvider>
                  <ChatRealtimeProvider>
                    <NavigationContainer ref={navigationRef} theme={navTheme} onReady={() => { trackScreen(navigationRef.getCurrentRoute()?.name); flushEventLinks(); flushInviteLinks(); flushCheckInLinks(); }} onStateChange={() => { trackScreen(navigationRef.getCurrentRoute()?.name); trackTabOrigin(); }}>
                      <RootNavigator />
                    </NavigationContainer>
                  </ChatRealtimeProvider>
                </OfflineChatProvider>
                {/* Every popup in the app (showDialog), themed. */}
                <DialogHost />
                {/* New Commits drop in from the top, over any screen. */}
                <CommitToast />
                <PushBanner />
              </NearbyProvider>
            </LiveProvider>
          </EventsProvider>
        </PrefsProvider>
      </AuthProvider>
    </>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ErrorBoundary where="app">
          <ThemedApp />
        </ErrorBoundary>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default App;
