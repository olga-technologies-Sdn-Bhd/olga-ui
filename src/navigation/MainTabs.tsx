import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { useEffect } from 'react';
import { House, MessageCircle, Radio, Ticket } from 'lucide-react-native';
import { NearbyBanner } from '../components/NearbyBanner';
import { InvitationsProvider, useInvitations } from '../context/InvitationsContext';
import { useLive } from '../context/LiveContext';
import { useNearby } from '../context/NearbyContext';
import { ChatStack } from './ChatStack';
import { HomeStack } from './HomeStack';
import { EventsStack } from './EventsStack';
import { GlassTab, GlassTabBar } from './GlassTabBar';
import { setEventOpener } from './eventLinks';
import { setInviteOpener } from './inviteLinks';
import { GoLiveStack } from './GoLiveStack';
import { navigationRef } from './navigationRef';
import { MainTabParamList } from './types';

const Tab = createBottomTabNavigator<MainTabParamList>();

// Invitations are fetched once here, so the Chat tab can show a dot and Chat > Commits the list.
export function MainTabs() {
  return (
    <InvitationsProvider>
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

  // An invitation link (now or held from before sign-in) opens the Accept screen.
  useEffect(() => {
    setInviteOpener((revision) => {
      if (!navigationRef.isReady()) return false;
      navigationRef.navigate('HomeTab', { screen: 'AcceptInvitation', params: { revision }, initial: false });
      return true;
    });
    return () => setInviteOpener(null);
  }, []);

  // While live (or available nearby) Go Live stays bold in the theme's main
  // colour, on any tab.
  const tabs: Record<keyof MainTabParamList, GlassTab> = {
    HomeTab: { icon: House, label: 'Home' },
    GoLiveTab: { icon: Radio, label: 'Go Live', strong: isLive || available },
    EventsTab: { icon: Ticket, label: 'Events' },
    ChatTab: {
      icon: MessageCircle,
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
    </>
  );
}
