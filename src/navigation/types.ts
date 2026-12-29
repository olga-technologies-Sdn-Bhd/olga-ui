import type { NavigatorScreenParams } from '@react-navigation/native';
import type { CommitWhen, SciContact } from '../api/types';


export type AuthStackParamList = {
  SignUp: undefined;
};

// Another member's profile; name and headline show while it loads.
export type MemberProfileParams = {
  memberId: string;
  name?: string;
  headline?: string;
  score?: number;
  // From a Go Live match: why they fit, where you are, and a Commit button.
  reason?: string;
  context?: string;
  liveEventId?: string;
  commit?: boolean;
};

export type HomeStackParamList = {
  Home: undefined;
  // Every update, from the bell or Home's See all.
  Updates: undefined;
  MemberProfile: MemberProfileParams;
  Profile: undefined;
  ProfileSetup: undefined;
  DeleteAccount: undefined;
  HowYouAppear: undefined;
  BlockedMembers: undefined;
  // Who can find the member by phone or email (on by default).
  Discovery: undefined;
  // What Ol-ga sends push notifications about.
  Notifications: undefined;
  // The member's Business or Project, the start of their Social Capital Index.
  Business: { resumeLive?: string; setup?: boolean } | undefined;
  // What the business offers and wants (OFFER and WANT).
  OfferWant: { ventureId: string; resumeLive?: string };
  // The business's Social Capital Index: the people scored for it.
  Sci: { ventureId?: string; name?: string } | undefined;
  // Everyone in the SCI, with search and band filters; band preselects one.
  // One person in your network (the prototype's person page).
  SciPerson: { contact: SciContact; role?: string; ventureId?: string; fromReminder?: boolean };
  SciPeople: { band?: 'NETWORK' | 'WAITLIST' | 'REPOSITORY'; ventureId?: string } | undefined;
  // Choose where contacts come from: this phone, Google.
  ConnectContacts: { ventureId?: string };
  // Which of those contacts are already on Ol-ga.
  PeopleYouMayKnow: { ventureId?: string };
  // Pick people from those contacts and send them invitation links; manage:
  // only the links already made.
  Invite: { ventureId?: string; manage?: boolean };
  // Someone opened an invitation link; the token is held in memory, not here.
  AcceptInvitation: { revision: number };
  // The Olga agent (a preview); prompt: sent as the first message.
  OlgaAgent: { prompt?: string } | undefined;
  // "How did it go with Nora?" after "Yes, we met" on Home.
  MeetingOutcome: { memberId: string; name: string; occurredAt?: string; commitId?: string; decision?: 'CONFIRM' | 'DENY' };
};

export type GoLiveStackParamList = {
  GoLive: { resumeLive?: string } | undefined;
  Filters: { draftGoal?: string; eventId?: string } | undefined;
  LiveMatches: undefined;
  EmptyRoom: undefined;
  Commit: { memberId: string; meetAgain?: boolean; displayName?: string; attemptId?: string };
  // Nearby: Go Live without an event (src/context/NearbyContext.tsx).
  NearbyPeople: undefined;
  NearbyCommit: { memberId: string };
  NearbyRequest: { requestId: string };
  // Go Live > Anywhere: the people general matching found.
  AnywhereMatches: undefined;
  MemberProfile: MemberProfileParams;
};

export type EventsStackParamList = {
  // section: open on Places (Home → "See all").
  Events: { section?: 'events' | 'places' } | undefined;
  // Olga.Core only exposes GET /v1/events (list) — no single-event detail
  // endpoint — so we carry the already-fetched event through navigation
  // instead of re-fetching by id.
  // Only the ID: screens read the latest event from EventsContext, since
  // admins can edit or cancel events at any time.
  EventDetail: { eventId: string; history?: boolean };
  WhosGoing: { eventId: string };
  // An Ol-ga place (Events → Places).
  PlaceDetail: { placeId: string };
  // Check in at the venue. eventId: the event page's scanner (any event's code
  // is still taken). token too: a code from outside the app (the phone's camera
  // on the venue QR), so no scan is needed. Neither: the Events tab's scanner.
  CheckInScan: { eventId?: string; token?: string } | undefined;
  // Create an event to host, or edit one (eventId). venueId: "Host here" on a place.
  HostEvent: { eventId?: string; venueId?: string } | undefined;
  // An event the member hosts.
  HostedEvent: { eventId: string };
  // Choose connections to invite to it.
  InviteGuests: { eventId: string };
};

// The Chat tab: two tabs, Commits (for you, sent, meetings) and Chats
// (conversations with connected members, online or over Bluetooth).
export type ChatTabKey = 'commits' | 'chats';
export type ChatStackParamList = {
  ChatHome: { tab?: ChatTabKey } | undefined;
  // conversationId once Ol-ga has it; memberId alone for a connection made
  // nearby that hasn't synced yet (Bluetooth only).
  Conversation: { conversationId?: string; memberId?: string };
  MemberProfile: MemberProfileParams;
  // picker: who chooses the spot when the plan is "Their choice" (the
  // receiver); unknown for meetings opened from the list.
  Meetup: { memberId?: string; name?: string; headline?: string; where: string; when: CommitWhen; eventName?: string; picker?: 'you' | 'them'; score?: number; conversationId?: string; justAccepted?: boolean };
};

export type MainTabParamList = {
  HomeTab: NavigatorScreenParams<HomeStackParamList> | undefined;
  NetworkTab: NavigatorScreenParams<HomeStackParamList> | undefined;
  GoLiveTab: NavigatorScreenParams<GoLiveStackParamList> | undefined;
  EventsTab: NavigatorScreenParams<EventsStackParamList> | undefined;
  ChatTab: NavigatorScreenParams<ChatStackParamList> | undefined;
};
