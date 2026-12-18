import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { useEffect } from 'react';
import { ChatTabIcon, EventsTabIcon, HomeTabIcon } from '../components/ProductTabIcons';
import { GoLiveMark } from '../components/GoLiveMark';
import { NetworkMark } from '../components/NetworkMark';
import { NearbyBanner } from '../components/NearbyBanner';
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
import { PushData, setPushOpener } from '../push/push';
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

  // A tapped notification (now or held from app start) opens what it's about.
  useEffect(() => {
    setPushOpener((data: PushData) => {
      if (!navigationRef.isReady()) return false;
      const eventId = data.event_id ?? (data.resource_type === 'EVENT' ? data.resource_id : undefined);
      if ((data.type === 'chat_message' || data.type === 'connection_accepted') && data.conversation_id) {
        // A new message, or a Commit accepted: the chat with that person.
        navigationRef.navigate('ChatTab', { screen: 'Conversation', params: { conversationId: data.conversation_id }, initial: false });
      } else if (data.type === 'connection_accepted' && data.member_id) {
        navigationRef.navigate('ChatTab', { screen: 'Conversation', params: { memberId: data.member_id }, initial: false });
      } else if (data.type === 'connection_request' || data.type === 'introduction_request') {
        navigationRef.navigate('ChatTab', { screen: 'ChatHome', params: { tab: 'commits' }, initial: false });
      } else if (data.type?.startsWith('event_') || data.type === 'hosted_event_invitation') {
        // Reminder, happening now, cancelled, changed, invited.
        if (eventId) navigationRef.navigate('EventsTab', { screen: 'EventDetail', params: { eventId }, initial: false });
        else navigationRef.navigate('EventsTab', { screen: 'Events', initial: false });
      } else {
        navigationRef.navigate('ChatTab', { screen: 'ChatHome', params: { tab: 'chats' }, initial: false });
      }
      return true;
    });
    return () => setPushOpener(null);
  }, []);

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
    </>
  );
}
