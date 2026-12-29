import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { useEffect } from 'react';
import { ChatTabIcon, EventsTabIcon, HomeTabIcon } from '../components/ProductTabIcons';
import { GoLiveMark } from '../components/GoLiveMark';
import { NetworkMark } from '../components/NetworkMark';
import { LiveExpiryBanner } from '../components/LiveExpiryBanner';
import { NearbyBanner } from '../components/NearbyBanner';
import { useAuth } from '../context/AuthContext';
import { usePrefs } from '../context/PrefsContext';
import { InvitationsProvider, useInvitations } from '../context/InvitationsContext';
import { useLive } from '../context/LiveContext';
import { useNearby } from '../context/NearbyContext';
import { ChatStack } from './ChatStack';
import { HomeStack } from './HomeStack';
import { NetworkStack } from './NetworkStack';
import { EventsStack } from './EventsStack';
import { GlassTab, GlassTabBar } from './GlassTabBar';
import { setEventOpener } from './eventLinks';
import { setInviteOpener } from './inviteLinks';
import { setCheckInOpener } from './checkInLinks';
import { setPushOpener } from '../push/push';
import { openPush } from '../push/openPush';
import { GoLiveStack } from './GoLiveStack';
import { navigationRef } from './navigationRef';
import { MainTabParamList } from './types';

const Tab = createBottomTabNavigator<MainTabParamList>();

// Invitations are fetched once here, so the Chat tab can show a dot and Chat > Commits the list.
export function MainTabs() {
  const { memberId } = useAuth();
  return (
    <InvitationsProvider key={memberId}>
      <MainTabsContent />
    </InvitationsProvider>
  );
}

function MainTabsContent() {
  const { isLive } = useLive();
  const { available } = useNearby();
  const { pending: invitations } = useInvitations();

  // Signed in: an event link (now or held from before sign-in) opens that event's page.
  useEffect(() => {
    setEventOpener((eventId) => {
      if (!navigationRef.isReady()) return false;
      navigationRef.navigate('EventsTab', { screen: 'EventDetail', params: { eventId }, initial: false });
      return true;
    });
    return () => setEventOpener(null);
  }, []);

  // A venue check-in code from the phone's camera (now or held from before
  // sign-in) goes straight to checking in, no second scan.
  useEffect(() => {
    setCheckInOpener(({ eventId, token }) => {
      if (!navigationRef.isReady()) return false;
      navigationRef.navigate('EventsTab', { screen: 'CheckInScan', params: { eventId, token }, initial: false });
      return true;
    });
    return () => setCheckInOpener(null);
  }, []);

  // An invitation link (now or held from before sign-in) opens the Accept screen.
  useEffect(() => {
    setInviteOpener((revision) => {
      if (!navigationRef.isReady()) return false;
      navigationRef.navigate('HomeTab', { screen: 'AcceptInvitation', params: { revision }, initial: false });
      return true;
    });
    return () => setInviteOpener(null);
  }, []);

  // Wait for this member's own notes before opening a local reminder.
  const { memberId } = useAuth();
  const { prefs, initialPrivacy } = usePrefs();
  const notes = initialPrivacy === undefined ? undefined : prefs.contactNotes;
  useEffect(() => {
    setPushOpener(data => openPush(data, memberId, notes));
    return () => setPushOpener(null);
  }, [memberId, notes]);

  // While live (or available nearby) Go Live stays bold in the theme's main
  // colour, on any tab.
  const tabs: Record<keyof MainTabParamList, GlassTab> = {
    HomeTab: { icon: HomeTabIcon, label: 'Home' },
    NetworkTab: { icon: NetworkMark, label: 'Network' },
    GoLiveTab: { icon: GoLiveMark, label: isLive ? 'Live' : 'Go Live', strong: isLive || available, primary: true },
    EventsTab: { icon: EventsTabIcon, label: 'Events' },
    ChatTab: {
      icon: ChatTabIcon,
      label: 'Chat',
      dot: invitations.length > 0,
      accessibilityLabel: invitations.length === 1 ? 'Chat, 1 invitation' : invitations.length > 1 ? `Chat, ${invitations.length} invitations` : undefined,
    },
  };

  return (
    <>
      <Tab.Navigator
        screenOptions={{ headerShown: false, animation: 'fade' }}
        tabBar={props => {
          // A conversation, the Olga agent and the check-in camera are full screen.
          const focused = getFocusedRouteNameFromRoute(props.state.routes[props.state.index]);
          if (focused === 'Conversation' || focused === 'OlgaAgent' || focused === 'CheckInScan') return null;
          return <GlassTabBar {...props} tabs={tabs} />;
        }}
      >
        <Tab.Screen name="HomeTab" component={HomeStack} />
        <Tab.Screen name="NetworkTab" component={NetworkStack} />
        <Tab.Screen name="GoLiveTab" component={GoLiveStack} />
        <Tab.Screen
          name="EventsTab"
          component={EventsStack}
          // The Events tab always lands on the list of all events, even if an
          // event page was opened from Home or a link.
          listeners={({ navigation }) => ({
            tabPress: e => {
              e.preventDefault();
              navigation.navigate('EventsTab', { screen: 'Events' });
            },
          })}
        />
        <Tab.Screen name="ChatTab" component={ChatStack} />
      </Tab.Navigator>
      <NearbyBanner />
      <LiveExpiryBanner />
    </>
  );
}
