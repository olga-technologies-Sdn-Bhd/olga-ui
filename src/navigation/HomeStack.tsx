import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { screenErrorLayout } from '../errors/ErrorBoundary';
import { HomeScreen } from '../screens/home/HomeScreen';
import { UpdatesScreen } from '../screens/home/UpdatesScreen';
import { OlgaAgentScreen } from '../screens/home/OlgaAgentScreen';
import { NotificationsScreen } from '../screens/profile/NotificationsScreen';
import { BlockedMembersScreen } from '../screens/profile/BlockedMembersScreen';
import { DiscoveryScreen } from '../screens/profile/DiscoveryScreen';
import { DeleteAccountScreen } from '../screens/profile/DeleteAccountScreen';
import { HowYouAppearScreen } from '../screens/profile/HowYouAppearScreen';
import { MemberProfileScreen } from '../screens/profile/MemberProfileScreen';
import { MeetingOutcomeScreen } from '../screens/home/MeetingOutcomeScreen';
import { ProfileScreen } from '../screens/profile/ProfileScreen';
import { ProfileSetupScreen } from '../screens/profile/ProfileSetupScreen';
import { AcceptInvitationScreen } from '../screens/sci/AcceptInvitationScreen';
import { BusinessScreen } from '../screens/sci/BusinessScreen';
import { ConnectContactsScreen } from '../screens/sci/ConnectContactsScreen';
import { InviteScreen } from '../screens/sci/InviteScreen';
import { PeopleYouMayKnowScreen } from '../screens/sci/PeopleYouMayKnowScreen';
import { OfferWantScreen } from '../screens/sci/OfferWantScreen';
import { SciPeopleScreen } from '../screens/sci/SciPeopleScreen';
import { SciPersonScreen } from '../screens/sci/SciPersonScreen';
import { SciScreen } from '../screens/sci/SciScreen';
import { HomeStackParamList } from './types';
import { STACK_OPTIONS } from './stackOptions';
import { returnToTabListeners } from './returnToTab';

const Stack = createNativeStackNavigator<HomeStackParamList>();

export function HomeStack() {
  return (
    <Stack.Navigator screenOptions={STACK_OPTIONS} screenListeners={returnToTabListeners} screenLayout={screenErrorLayout}>
      <Stack.Screen name="Home" component={HomeScreen} />
      <Stack.Screen name="Updates" component={UpdatesScreen} />
      <Stack.Screen name="Profile" component={ProfileScreen} />
      <Stack.Screen name="MemberProfile" component={MemberProfileScreen} />
      <Stack.Screen name="MeetingOutcome" component={MeetingOutcomeScreen} />
      <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
      <Stack.Screen name="HowYouAppear" component={HowYouAppearScreen} />
      <Stack.Screen name="BlockedMembers" component={BlockedMembersScreen} />
      <Stack.Screen name="Notifications" component={NotificationsScreen} />
      <Stack.Screen name="Discovery" component={DiscoveryScreen} />
      <Stack.Screen name="Business" component={BusinessScreen} />
      <Stack.Screen name="OfferWant" component={OfferWantScreen} />
      <Stack.Screen name="Sci" component={SciScreen} />
      <Stack.Screen name="SciPeople" component={SciPeopleScreen} />
      <Stack.Screen name="SciPerson" component={SciPersonScreen} />
      <Stack.Screen name="ConnectContacts" component={ConnectContactsScreen} />
      <Stack.Screen name="PeopleYouMayKnow" component={PeopleYouMayKnowScreen} />
      <Stack.Screen name="Invite" component={InviteScreen} />
      <Stack.Screen name="AcceptInvitation" component={AcceptInvitationScreen} getId={({ params }) => String(params.revision)} />
      {/* Olga rises from the bottom, like a sheet you close with X. */}
      <Stack.Screen name="OlgaAgent" component={OlgaAgentScreen} options={{ animation: 'slide_from_bottom' }} />
    </Stack.Navigator>
  );
}
