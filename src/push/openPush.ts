import { navigationRef } from '../navigation/navigationRef';
import type { PushData } from './push';

// Opens the screen a notification is about. False until navigation is ready.
export function openPush(data: PushData): boolean {
  if (!navigationRef.isReady()) return false;
  if (data.type === 'live_expiry') {
    // A tap opens review only. Current local and server state decide what can be reused.
    navigationRef.navigate('GoLiveTab', { screen: 'GoLive', initial: false });
    return true;
  }
  if (data.type === 'intent_missing' || data.type === 'intent_review') {
    navigationRef.navigate('HomeTab', { screen: 'Business', params: { setup: true }, initial: false });
    return true;
  }
  if (data.type === 'step_reminder' && data.contact) {
    // A next step that's due: that person's page.
    try {
      navigationRef.navigate('HomeTab', { screen: 'SciPerson', params: { contact: JSON.parse(data.contact), role: data.role }, initial: false });
      return true;
    } catch {
      // Unreadable: fall through to the chats list.
    }
  }
  const eventId = data.event_id ?? (data.resource_type === 'EVENT' ? data.resource_id : undefined);
  if ((data.type === 'chat_message' || data.type === 'connection_accepted' || data.type === 'meeting_time') && data.conversation_id) {
    // A new message, a Commit accepted, or time to meet: the chat with that person.
    navigationRef.navigate('ChatTab', { screen: 'Conversation', params: { conversationId: data.conversation_id }, initial: false });
  } else if (data.type === 'connection_accepted' && data.member_id) {
    navigationRef.navigate('ChatTab', { screen: 'Conversation', params: { memberId: data.member_id }, initial: false });
  } else if (data.type === 'match') {
    // New people who fit, at the event or anywhere.
    navigationRef.navigate('GoLiveTab', { screen: 'GoLive', initial: false });
  } else if (data.type === 'meeting_confirm') {
    // The "Did you meet…?" cards are in Updates.
    navigationRef.navigate('HomeTab', { screen: 'Updates', initial: false });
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
}
