import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { screenErrorLayout } from '../errors/ErrorBoundary';
import { ChatScreen } from '../screens/chat/ChatScreen';
import { ConversationScreen } from '../screens/chat/ConversationScreen';
import { MeetupScreen } from '../screens/commits/MeetupScreen';
import { MemberProfileScreen } from '../screens/profile/MemberProfileScreen';
import { STACK_OPTIONS } from './stackOptions';
import { returnToTabListeners } from './returnToTab';
import { ChatStackParamList } from './types';

const Stack = createNativeStackNavigator<ChatStackParamList>();

export function ChatStack() {
  return (
    <Stack.Navigator screenOptions={STACK_OPTIONS} screenListeners={returnToTabListeners} screenLayout={screenErrorLayout}>
      <Stack.Screen name="ChatHome" component={ChatScreen} />
      <Stack.Screen name="Meetup" component={MeetupScreen} />
      <Stack.Screen name="Conversation" component={ConversationScreen} />
      <Stack.Screen name="MemberProfile" component={MemberProfileScreen} />
    </Stack.Navigator>
  );
}
