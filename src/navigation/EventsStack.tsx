import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { PlaceDetailScreen } from '../screens/places/PlaceDetailScreen';
import { screenErrorLayout } from '../errors/ErrorBoundary';
import { EventDetailScreen } from '../screens/events/EventDetailScreen';
import { EventsScreen } from '../screens/events/EventsScreen';
import { CheckInScanScreen } from '../screens/events/CheckInScanScreen';
import { WhosGoingScreen } from '../screens/events/WhosGoingScreen';
import { HostEventScreen } from '../screens/events/HostEventScreen';
import { HostedEventScreen } from '../screens/events/HostedEventScreen';
import { InviteGuestsScreen } from '../screens/events/InviteGuestsScreen';
import { EventsStackParamList } from './types';
import { STACK_OPTIONS } from './stackOptions';
import { returnToTabListeners } from './returnToTab';

const Stack = createNativeStackNavigator<EventsStackParamList>();

export function EventsStack() {
  return (
    <Stack.Navigator screenOptions={STACK_OPTIONS} screenListeners={returnToTabListeners} screenLayout={screenErrorLayout}>
      <Stack.Screen name="Events" component={EventsScreen} />
      <Stack.Screen name="EventDetail" component={EventDetailScreen} />
      <Stack.Screen name="WhosGoing" component={WhosGoingScreen} />
      <Stack.Screen name="PlaceDetail" component={PlaceDetailScreen} />
      <Stack.Screen name="HostEvent" component={HostEventScreen} />
      <Stack.Screen name="HostedEvent" component={HostedEventScreen} />
      <Stack.Screen name="InviteGuests" component={InviteGuestsScreen} />
      <Stack.Screen name="CheckInScan" component={CheckInScanScreen} options={{ animation: 'slide_from_bottom' }} />
    </Stack.Navigator>
  );
}
