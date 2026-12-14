import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { screenErrorLayout } from '../errors/ErrorBoundary';
import { MemberProfileScreen } from '../screens/profile/MemberProfileScreen';
import { BusinessScreen } from '../screens/sci/BusinessScreen';
import { InviteScreen } from '../screens/sci/InviteScreen';
import { OfferWantScreen } from '../screens/sci/OfferWantScreen';
import { SciPeopleScreen } from '../screens/sci/SciPeopleScreen';
import { SciScreen } from '../screens/sci/SciScreen';
import { HomeStackParamList } from './types';
import { STACK_OPTIONS } from './stackOptions';

const Stack = createNativeStackNavigator<HomeStackParamList>();

// The reference gives Network its own primary tab. These are the existing SCI
// screens and services, exposed through a dedicated stack without duplicating
// or replacing any of their data and invitation flows.
export function NetworkStack() {
  return (
    <Stack.Navigator initialRouteName="Sci" screenOptions={STACK_OPTIONS} screenLayout={screenErrorLayout}>
      <Stack.Screen name="Sci" component={SciScreen} />
      <Stack.Screen name="SciPeople" component={SciPeopleScreen} />
      <Stack.Screen name="Business" component={BusinessScreen} />
      <Stack.Screen name="OfferWant" component={OfferWantScreen} />
      <Stack.Screen name="Invite" component={InviteScreen} />
      <Stack.Screen name="MemberProfile" component={MemberProfileScreen} />
    </Stack.Navigator>
  );
}
