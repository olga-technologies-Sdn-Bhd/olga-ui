import type { NearbyDecision } from '../nearby/types';
import { acceptMemberSession, apiSessionRevision, type SessionCredentials } from '../auth/apiSession';
import { reconcilePendingScores } from '../sci/pendingScores';
import { CORE_API_URL } from '../config/env';
import { ApiError, getMemberId, imageHeaders, INVALID_RESPONSE, makeApiClient, RequestOptions, withEtag, withRetries } from './client';
import { cached, cachedWithStatus, isOffline, readCachedValue } from './offlineCache';
import type {
  MemberUpdate,
  EventInvitation,
  HostedEvent,
  HostedEventDashboard,
  HostedEventRequest,
  HostingVenueOption,
  VenueDetail,
  VenueSummary,
  AcceptCommitResponse,
  AcceptInvitationResponse,
  CreateInviteBatchRequest,
  CreateVentureRequest,
  ContactMatch,
  ContactMatchItem,
  ImportContactsRequest,
  ImportContactsResponse,
  InviteBatchBody,
  InviteBatchDetail,
  ImportedContactPage,
  OpenedInvitation,
  PendingInvitation,
  ResendInvitationResponse,
  SciSummary,
  SciReachOutPage,
  SciHistory,
  SciHistoryRange,
  CreateOutcomeRequest,
  DiscoveryPreference,
  InAppNotificationPage,
  NotificationPreference,
  NotificationPreferenceRequest,
  OutcomeDecision,
  RelationshipOutcome,
  RelationshipInteraction,
  RelationshipInteractionPage,
  MeetingResultCode,
  SciPage,
  VentureBody,
  MemberReportRequest,
  MemberReportResponse,
  BlockedMember,
  CommitQuota,
  Connection,
  IncomingCommit,
  MeetingPage,
  MeetingSpot,
  OutgoingCommit,
  SendCommitRequest,
  SendCommitResponse,
  SyncPage,
  ChatMessage,
  MessageHistoryPage,
  Conversation,
  ConversationPage,
  Device,
  DeviceRegistrationRequest,
  MessageReceiptRequest,
  EventAttendeesResponse,
  MessageReportRequest,
  MessageReportResponse,
  SendMessageRequest,
  ConsentPolicy,
  ConsentRequest,
  ConnectionRequestCreate,
  ConnectionRequestResponse,
  ConsentResponse,
  EventRegistration,
  EventSummary,
  LiveModeRequest,
  LiveModeSession,
  LiveStatus,
  MemberContactUpdateRequest,
  MemberLookupBody,
  MemberLookupRequest,
  MemberPhoneLookupRequest,
  PhoneVerificationCheckRequest,
  PhoneVerificationCheckResponse,
  PhoneVerificationRequest,
  PhoneVerificationResponse,
  PresenceRequest,
  PrivacyRequestCreate,
  PrivacyRequestResponse,
  ProfileBody,
  ProfileImageUploadResponse,
  RegisterMemberBody,
  RegisterMemberRequest,
  UpdateProfileRequest,
} from './types';

const invitationPath = (eventId: string) => `/v1/me/event-invitations/${encodeURIComponent(eventId)}`;
const hostedPath = (eventId: string) => `/v1/me/hosted-events/${encodeURIComponent(eventId)}`;
const conversationPath = (conversationId: string) => `/v1/conversations/${encodeURIComponent(conversationId)}`;
const messagePath = (messageId: string) => `/v1/messages/${encodeURIComponent(messageId)}`;

const client = makeApiClient(CORE_API_URL, { sendAccessToken: true });

export type CoreEvent = EventSummary & {
};
type EventHistoryPage = { items: CoreEvent[]; next_cursor: string | null };

// A picture chosen on the phone, as React Native's FormData wants it.
export type PictureFile = { uri: string; name: string; type: string };

// thumbnail 64, small 256, large 512 px (WebP, square).
export type PictureSize = 'thumbnail' | 'small' | 'large';

// Where a member's picture is loaded from, and the headers it needs (Core
// serves it only to signed-in members). The URL stays the same when a picture
// is replaced, so `version` (the profile etag) keeps an old copy from showing.
export function memberPictureSource(memberId: string, size: PictureSize, version?: string | null) {
  const v = version ? `&v=${encodeURIComponent(version)}` : '';
  return {
    uri: `${CORE_API_URL}/v1/members/${encodeURIComponent(memberId)}/profile-picture?size=${size}${v}`,
    headers: imageHeaders(),
  };
}

// SCI lists are read a page at a time. limit is 1-100 (default 50); the
// cursor is Core's own and goes back exactly as it came, only URL-encoded.
export const SCI_PAGE_SIZE = 50;

export function pagedPath(base: string, params: { limit?: number; cursor?: string | null } = {}) {
  const limit = Math.min(100, Math.max(1, Math.floor(params.limit ?? SCI_PAGE_SIZE)));
  const cursor = params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : '';
  return `${base}?limit=${limit}${cursor}`;
}

let emailProofProvider: () => string | null = () => null;
export function setEmailProofProvider(provider: () => string | null) { emailProofProvider = provider; }

async function sessionResponse<T extends SessionCredentials & { e_tag?: string }>(pending: Promise<{ data: T; headers: Headers }>) {
  const expectedRevision = apiSessionRevision();
  const response = await pending;
  await acceptMemberSession(response.data, expectedRevision);
  return withEtag(response);
}

// Share reads within one login. Publish each page to the screen, but only cache a complete feed.
type PageListener<T> = (items: T[]) => void;
function commitFeed<T extends { request_id: string }>(direction: 'incoming' | 'outgoing') {
  type Flight = {
    revision: ReturnType<typeof apiSessionRevision>;
    listeners: Set<PageListener<T>>;
    snapshot: T[];
    promise: Promise<T[]>;
  };
  let current: Flight | undefined;
  function read(listener?: PageListener<T>): Promise<T[]> {
    const revision = apiSessionRevision();
    if (current && current.revision === revision) {
      if (listener) {
        current.listeners.add(listener);
        if (current.snapshot.length) listener(current.snapshot);
      }
      return current.promise;
    }
    const listeners = new Set<PageListener<T>>();
    if (listener) listeners.add(listener);
    const name = direction === 'incoming' ? 'commits-in' : 'commits-out';
    const flight: Flight = { revision, listeners, snapshot: [], promise: Promise.resolve([]) };
    current = flight;
    const check = () => {
      if (apiSessionRevision() !== revision || current !== flight) throw new Error('Request feed changed');
    };
    flight.promise = cached<T[]>(name, async () => {
      const rows = new Map<string, T>();
      const cursors = new Set<string>();
      let cursor: string | null = null;
      try {
        do {
          const path: string = '/v1/me/commits/' + direction + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
          const page = await withRetries(timeoutMs => {
            check();
            return client.send<T[]>('GET', path, undefined, { timeoutMs });
          }, [10000, 12000], 2000);
          check();
          for (const item of page.data) rows.set(item.request_id, item);
          cursor = page.headers.get('X-Next-Cursor');
          if (cursor) {
            if (cursors.has(cursor)) throw new Error('Repeated request cursor');
            cursors.add(cursor);
            flight.snapshot = Array.from(rows.values());
            for (const notify of listeners) notify(flight.snapshot);
          }
        } while (cursor);
        return Array.from(rows.values());
      } catch (error) {
        // An offline cached first page must not overwrite freshly received pages.
        if (rows.size && isOffline(error)) throw new Error('Could not finish loading requests');
        throw error;
      }
    }).finally(() => { if (current === flight) current = undefined; });
    return flight.promise;
  }
  return { read, invalidate: () => { current = undefined; } };
}
const inbox = commitFeed<IncomingCommit>('incoming');
const sent = commitFeed<OutgoingCommit>('outgoing');

export const coreApi = {
  challenge: (options?: { appReview: boolean }) => client.post<{
    ticket: string; nonce: string; state: string; google_audience?: string; apple_enabled?: boolean; app_review_enabled?: boolean;
  }>(options?.appReview ? '/v1/auth/challenge?app_review=true' : '/v1/auth/challenge', {}),
  resolveIdentity: (proof: { ticket: string; provider: string; value?: string; verification_token?: string; authorization_code?: string }, options?: RequestOptions) =>
    client.post<{ status: 'NEW_MEMBER' | 'EXISTING_MEMBER'; display_name?: string; expires_at: string }>('/v1/auth/resolve', proof, options),
  finishLogin: (ticket: string, displayName: string | undefined, options: RequestOptions) =>
    sessionResponse(client.send<MemberLookupBody>('POST', displayName === undefined ? '/v1/auth/sign-in' : '/v1/auth/sign-up',
      { ticket, display_name: displayName, accepted_terms: displayName !== undefined }, options)),
  revokeSession: () => client.del<void>('/v1/auth/session'),
  // After identity verification, Core returns the application session.
  registerMember: async (body: RegisterMemberRequest, options?: RequestOptions) =>
    sessionResponse(client.send<RegisterMemberBody>('POST', '/v1/members', body, options)),

  linkVerifiedEmail: async (email: string, phone: string, proof: string, emailToken: string, options?: RequestOptions) =>
    sessionResponse(client.send<MemberLookupBody>('POST', '/v1/members/link-email', {
      email, phone, phone_verification_token: proof,
    }, { ...options, headers: { ...options?.headers, Authorization: `Bearer ${emailToken}` } })),

  // Existing member for a verified email (reinstall / new device / 409
  // recovery). No X-Member-Id. 404 MEMBER_NOT_REGISTERED = new user.
  lookupMember: async (email: string, options?: RequestOptions) => {
    const proof = emailProofProvider();
    return sessionResponse(client.send<MemberLookupBody>('POST', '/v1/members/lookup', { email } satisfies MemberLookupRequest,
      { ...options, headers: { ...options?.headers, ...(proof ? { Authorization: `Bearer ${proof}` } : {}) } }));
  },

  // A send or check may consume a provider attempt even on timeout.
  // Send once per user action with a fresh Idempotency-Key.
  sendPhoneCode: (phone: string, options?: RequestOptions) =>
    client.post<PhoneVerificationResponse>(
      '/v1/auth/phone/verifications',
      { phone, channel: 'sms' } satisfies PhoneVerificationRequest,
      options
    ),

  checkPhoneCode: (phone: string, code: string, options?: RequestOptions) =>
    client.post<PhoneVerificationCheckResponse>(
      '/v1/auth/phone/verification-checks',
      { phone, code } satisfies PhoneVerificationCheckRequest,
      options
    ),

  // Existing member for a verified phone. No X-Member-Id. 404
  // MEMBER_NOT_REGISTERED = new user.
  lookupMemberByPhone: async (phone: string, verificationToken: string, options?: RequestOptions) =>
    sessionResponse(
      client.send<MemberLookupBody>(
        'POST',
        '/v1/members/lookup/phone',
        { phone, verification_token: verificationToken } satisfies MemberPhoneLookupRequest,
        options
      )
    ),

  // Businesses and the Social Capital Index. Every write is its own logical
  // action (new Idempotency-Key); reuse the key only to retry that exact
  // request. Contact details and invitation tokens are never logged.
  createVenture: async (body: CreateVentureRequest, options?: RequestOptions) =>
    withEtag(await client.send<VentureBody>('POST', '/v1/ventures', body, options)),

  // The member's businesses (to bring one back after a reinstall) and one by
  // ID. The list's shape isn't in the guide: read it with businessesFrom().
  listVentures: (options?: RequestOptions) => client.get<unknown>('/v1/ventures', options),

  getVenture: async (ventureId: string, options?: RequestOptions) =>
    withEtag(await client.send<VentureBody>('GET', `/v1/ventures/${encodeURIComponent(ventureId)}`, undefined, options)),

  importContacts: (body: ImportContactsRequest, options?: RequestOptions) =>
    client.post<ImportContactsResponse>('/v1/contacts/imports', body, options),

  // At most 500 contacts a call; they are only looked up, never stored.
  matchContacts: (contacts: ContactMatchItem[], options?: RequestOptions) =>
    client.post<{ matches: ContactMatch[]; ineligible_refs: string[] }>('/v1/contacts/matches', { contacts }, options),

  createInviteBatch: async (body: CreateInviteBatchRequest, options?: RequestOptions) =>
    withEtag(await client.send<InviteBatchBody>('POST', '/v1/invite-batches', body, options)),

  // The token is exactly 64 hex characters; it travels in the path, so the
  // client must never log request URLs.
  acceptInvitation: (token: string, options?: RequestOptions) =>
    client.post<AcceptInvitationResponse>(`/v1/invitations/${encodeURIComponent(token)}/accept`, undefined, options),

  // The Social Capital Index (SCI), the member's own (not per business).
  // Summary: counts, projection_status and the goal. Contacts: the people, with
  // flags that say what counts. Reach-out: who to contact next, in rank order.
  getSciSummary: async (options?: RequestOptions) => {
    const memberId = getMemberId();
    const summary = await client.get<SciSummary>('/v1/sci/summary', options);
    if (memberId && getMemberId() === memberId) await reconcilePendingScores(memberId, summary);
    return summary;
  },

  getSciContacts: (params?: { limit?: number; cursor?: string | null; band?: 'NETWORK' | 'WAITLIST' | 'REPOSITORY'; contact_member_id?: string; link_id?: string }, options?: RequestOptions) =>
    client.get<SciPage>(pagedPath('/v1/sci/contacts', params) + (params?.band ? `&band=${params.band}` : '')
      + (params?.contact_member_id ? `&contact_member_id=${encodeURIComponent(params.contact_member_id)}` : '')
      + (params?.link_id ? `&link_id=${encodeURIComponent(params.link_id)}` : ''), options),

  getSciHistory: (range: SciHistoryRange = '30d', options?: RequestOptions) =>
    client.get<SciHistory>(`/v1/sci/history?range=${range}`, options),

  getSciReachOut: (params?: { limit?: number; cursor?: string | null }, options?: RequestOptions) =>
    client.get<SciReachOutPage>(pagedPath('/v1/sci/reach-out', params), options),

  // Verified relationship outcomes. Only for a Connected member; points count
  // once both members confirm. There is no list call yet, so keep what create
  // returns.
  createRelationshipOutcome: async (body: CreateOutcomeRequest, options?: RequestOptions) =>
    withEtag(await client.send<RelationshipOutcome>('POST', '/v1/relationship-outcomes', body, options)),

  decideRelationshipOutcome: async (outcomeId: string, decision: OutcomeDecision, options?: RequestOptions) =>
    withEtag(
      await client.send<RelationshipOutcome>(
        'POST',
        `/v1/relationship-outcomes/${encodeURIComponent(outcomeId)}/decisions`,
        { decision },
        options
      )
    ),

  getPendingMeetings: (params?: { limit?: number; cursor?: string | null }) =>
    client.get<RelationshipInteractionPage>(pagedPath('/v1/meeting-confirmations', { limit: 100, ...params })),

  respondToMeeting: (commitId: string, decision: 'CONFIRM' | 'DENY', result?: MeetingResultCode, options?: RequestOptions) =>
    client.post<RelationshipInteraction>(`/v1/meeting-confirmations/${encodeURIComponent(commitId)}/responses`, { decision, ...(result ? { meeting_result_code: result } : {}) }, options),

  getContactInteractions: (memberId: string, params?: { limit?: number; cursor?: string | null }) =>
    client.get<RelationshipInteractionPage>(pagedPath(`/v1/contacts/${encodeURIComponent(memberId)}/interactions`, { limit: 20, ...params })),

  // In-app notifications (metadata only) and their preferences.
  getNotifications: (params?: { limit?: number; cursor?: string | null }, options?: RequestOptions) =>
    client.get<InAppNotificationPage>(pagedPath('/v1/notifications', { limit: 20, ...params }), options),

  // Saved choices only: a purpose with no entry is on.
  getNotificationPreferences: (options?: RequestOptions) =>
    client.get<NotificationPreference[]>('/v1/me/notification-preferences', options),

  updateNotificationPreference: async (body: NotificationPreferenceRequest, options?: RequestOptions) =>
    withEtag(await client.send<NotificationPreference>('PATCH', '/v1/me/notification-preferences', body, options)),

  // Who may find this member by phone or email. On by default. Read first,
  // then write with the ETag from the read.
  getDiscoveryPreference: async (options?: RequestOptions) =>
    withEtag(await client.send<DiscoveryPreference>('GET', '/v1/me/discovery-preference', undefined, options)),

  updateDiscoveryPreference: async (
    body: { find_by_phone: boolean; find_by_email: boolean },
    ifMatch: string,
    options?: RequestOptions
  ) =>
    withEtag(
      await client.send<DiscoveryPreference>('PUT', '/v1/me/discovery-preference', body, {
        ...options,
        headers: { ...options?.headers, 'If-Match': ifMatch },
      })
    ),

  // Imported people with their latest invitation (limit 1-100).
  listImportedContacts: (cursor?: string | null, limit = 100) =>
    client.get<ImportedContactPage>(`/v1/contacts?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),

  getInviteBatch: (batchId: string) => client.get<InviteBatchDetail>(`/v1/invite-batches/${encodeURIComponent(batchId)}`),

  // A new token: share a new link. Pass the same idempotencyKey when retrying.
  resendInvitation: (invitationId: string, expiresInDays: number, options?: RequestOptions) =>
    client.post<ResendInvitationResponse>(
      `/v1/invitations/${encodeURIComponent(invitationId)}/resend`,
      { expires_in_days: expiresInDays },
      options,
    ),

  // The link stops working and the invite leaves the invitee's inbox. 204;
  // repeating is fine. 409 INVITATION_NOT_REVOKABLE once accepted.
  revokeInvitation: (invitationId: string, options?: RequestOptions) =>
    client.post<void>(`/v1/invitations/${encodeURIComponent(invitationId)}/revoke`, undefined, options),

  // Permanently deletes an imported contact (label, lookups, link, invitations
  // and scores). A connection/chat with them stays. 204; repeating is fine.
  // 409 CONTACT_NOT_REMOVABLE for contacts that weren't imported.
  removeContact: (linkId: string, options?: RequestOptions) =>
    client.del<void>(`/v1/contacts/${encodeURIComponent(linkId)}`, options),

  // Dev Core requires an Idempotency-Key here too (400 without one), so a fresh
  // one is sent. The token is in the path, so the URL must never be logged.
  openInvitation: (token: string) =>
    client.post<OpenedInvitation>(`/v1/invitations/${encodeURIComponent(token)}/open`),

  // Invitations waiting for me (no link needed), and accepting one of them:
  // the same answer as accepting by link.
  listPendingInvitations: (cursor?: string) =>
    client.get<PendingInvitation[] | { items: PendingInvitation[]; next_cursor?: string | null }>(
      '/v1/me/invitations?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      { timeoutMs: 10000 }
    ),
  acceptPendingInvitation: (invitationId: string, options?: RequestOptions) =>
    client.post<AcceptInvitationResponse>(`/v1/me/invitations/${encodeURIComponent(invitationId)}/accept`, undefined, options),

  // Reads marked cached() are kept on the phone (encrypted) and answered from
  // there when there's no network: see offlineCache.ts.
  getProfileIndustries: () => client.get<{ code: string; name: string; sort_order: number }[]>('/v1/profile-industries'),

  getMyProfile: (options?: RequestOptions) =>
    cached('profile', async () => withEtag(await client.send<ProfileBody>('GET', '/v1/me/profile', undefined, options))),

  // Full replace: send every field. ifMatch is the etag from the last
  // register/read/update, quotes included (e.g. "\"1\"").
  updateContactIdentity: async (body: MemberContactUpdateRequest, ifMatch: string, options?: RequestOptions) => {
    const profile = withEtag(await client.send<ProfileBody>('PUT', '/v1/me/contact-identity', body, {
      ...options, headers: { ...options?.headers, 'If-Match': ifMatch },
    }));
    return cached('profile', async () => profile);
  },
  updateMyProfile: async (body: UpdateProfileRequest, ifMatch: string, options?: RequestOptions) =>
    withEtag(
      await client.send<ProfileBody>('PATCH', '/v1/me/profile', body, {
        ...options,
        headers: { ...options?.headers, 'If-Match': ifMatch },
      })
    ),

  // Upload or replace. 202: the picture is checked and resized by a worker, so
  // read the profile until profile_image_status is READY or REJECTED. ifMatch
  // is the profile etag; reuse the same idempotencyKey only to retry this same
  // file.
  uploadProfilePicture: async (file: PictureFile, ifMatch: string, options?: RequestOptions) => {
    const form = new FormData();
    form.append('file', file as unknown as Blob);
    const r = await client.send<ProfileImageUploadResponse>('PUT', '/v1/me/profile-picture', form, {
      ...options,
      headers: { ...options?.headers, 'If-Match': ifMatch },
    });
    return { ...r.data, etag: r.data.etag ?? r.headers.get('ETag') ?? '' };
  },

  // 200 with the updated profile. Idempotent.
  deleteProfilePicture: async (ifMatch: string, options?: RequestOptions) =>
    withEtag(
      await client.send<ProfileBody>('DELETE', '/v1/me/profile-picture', undefined, {
        ...options,
        headers: { ...options?.headers, 'If-Match': ifMatch },
      })
    ),

  getEventAttendees: (eventId: string) =>
    cached('attendees', () => client.get<EventAttendeesResponse>(`/v1/events/${encodeURIComponent(eventId)}/attendees`), eventId),

  getActiveConsentPolicy: (purposeCode: string) =>
    client.get<ConsentPolicy>(`/v1/consent-policies/${encodeURIComponent(purposeCode)}`),

  recordConsent: (body: ConsentRequest, options?: RequestOptions) =>
    client.post<ConsentResponse>('/v1/me/consents', body, options),

  getMember: async (memberId: string, options?: RequestOptions) => {
    return withEtag(await client.send<ProfileBody>('GET', `/v1/members/${encodeURIComponent(memberId)}`, undefined, options));
  },

  getEvents: (options?: RequestOptions) => cachedWithStatus<CoreEvent[]>('events', async () => {
    const events = await client.get<EventSummary[]>('/v1/events', options);
    if (!Array.isArray(events)) throw new ApiError(200, INVALID_RESPONSE, 'Unexpected event list');
    return events;
  }),
  getEventHistory: (cursor: string | null, options?: RequestOptions) => {
    const load = async () => {
      const page = await client.get<EventHistoryPage>(`/v1/me/events/history${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, options);
      if (!Array.isArray(page?.items)) throw new ApiError(200, INVALID_RESPONSE, 'Unexpected event history');
      return page;
    };
    return cursor ? load().then(value => ({ value, fromCache: false })) : cachedWithStatus('event-history', load);
  },
  getEventHistoryItem: async (eventId: string, options?: RequestOptions): Promise<CoreEvent> => {
    try {
      const event = await client.get<CoreEvent>(`/v1/me/events/history/${encodeURIComponent(eventId)}`, options);
      if (event?.event_id !== eventId || (event.status !== 'COMPLETED' && event.status !== 'CANCELLED'))
        throw new ApiError(200, INVALID_RESPONSE, 'Unexpected historical event');
      return event;
    } catch (error) {
      if (!isOffline(error)) throw error;
      const page = await readCachedValue<EventHistoryPage>('event-history');
      const event = page?.items.find(item => item.event_id === eventId);
      if (event) return event;
      throw error;
    }
  },
  // Idempotent server-side: registering twice returns the same registration.
  registerForEvent: async (eventId: string, options?: RequestOptions) => {
    return client.post<EventRegistration>(`/v1/events/${eventId}/register`, undefined, options);
  },
  // Self check-in with the venue's QR token (Core #68): from 2 h before the
  // start until the end. A repeat scan returns the same check-in.
  checkInToEvent: (eventId: string, token: string, options?: RequestOptions) =>
    client.post<EventRegistration>(`/v1/events/${encodeURIComponent(eventId)}/check-in`, { token }, options),
  primaryIntent: () => client.get<import('./types').PrimaryIntent>('/v1/me/primary-intent', { timeoutMs: 12000 }),
  removePrimaryIntent: (version: string) => client.del<void>('/v1/me/primary-intent',
    { headers: { 'If-Match': version } }),
  retrySci: () => client.post('/v1/sci/retry', {}),
  // Starts Live Mode, or extends the same session when already live.
  liveStatus: () => client.get<LiveStatus>('/v1/me/live-status', { timeoutMs: 10000 }),
  saveLivePreferences: (paused: boolean, commitFrom: LiveStatus['commit_from'], version: string) =>
    client.put<LiveStatus>('/v1/me/live-preferences', { paused, commit_from: commitFrom },
      { headers: { 'If-Match': version }, timeoutMs: 12000 }),
  publishSharing: (intentId: string, until: string, version: string, options: RequestOptions, shareId?: string) =>
    client.post<LiveStatus>('/v1/me/share-intent', { intent_id: intentId, until, share_id: shareId },
      { ...options, headers: { 'If-Match': version } }),
  intentVisibility: () => client.get<{ items: { field_code: string; audience: string; e_tag: string }[] }>('/v1/me/field-visibility'),
  saveIntentVisibility: (show: boolean, version: string) =>
    client.put('/v1/me/field-visibility/INTENT', { audience: show ? 'CONNECTED' : 'PRIVATE' }, { headers: { 'If-Match': version } }),
  startLiveMode: async (eventId: string, body: LiveModeRequest, options?: RequestOptions): Promise<LiveModeSession> => {
    return client.post<LiveModeSession>(`/v1/events/${eventId}/live-mode`, body, options);
  },
  // GOL-02: more time on the same session (same matches, no new search),
  // never past the event's end. 409 LIVE_MODE_NOT_ACTIVE once it has ended.
  extendLiveMode: async (eventId: string, durationMinutes: number, sessionId: string, options?: RequestOptions): Promise<LiveModeSession> => {
    return client.post<LiveModeSession>(`/v1/events/${eventId}/live-mode/extend`, { duration_minutes: durationMinutes, session_id: sessionId }, options);
  },
  // 404 LIVE_MODE_NOT_ACTIVE means already stopped/expired — treat as success.
  stopLiveMode: async (eventId: string, sessionId: string, options?: RequestOptions) => {
    return client.del<void>(`/v1/events/${eventId}/live-mode?session_id=${encodeURIComponent(sessionId)}`, options);
  },
  recordPresence: async (eventId: string, body: PresenceRequest, options?: RequestOptions) => {
    return client.post<void>(`/v1/events/${eventId}/presence`, body, options);
  },

  // Commits (Docs/Core Commit API (for mobile).md).
  sendCommit: (body: SendCommitRequest, options?: RequestOptions) => {
    const path = '/v1/connection-requests';
    if (!options?.idempotencyKey || options.timeoutMs || options.signal)
      return client.post<SendCommitResponse>(path, body, options);
    const revision = apiSessionRevision();
    return withRetries(timeoutMs => {
      if (apiSessionRevision() !== revision) throw new Error('Session changed');
      return client.post<SendCommitResponse>(path, body, { ...options, timeoutMs });
    }, [10000, 12000], 2000);
  },
  getUpdates: () => client.get<MemberUpdate[]>('/v1/me/updates'),
  // Events the member hosts. Every change after create sends the event's e_tag as If-Match.
  getHostedEvents: () => client.get<HostedEvent[]>('/v1/me/hosted-events'),
  getHostedEvent: (eventId: string) => client.get<HostedEvent>(hostedPath(eventId)),
  getHostingVenues: () => client.get<HostingVenueOption[]>('/v1/me/hosting-venue-options'),
  getHostingVenueOverlap: (venueId: string, startsAt: string, endsAt: string, eventId?: string) => {
    const query = new URLSearchParams({ startsAt, endsAt });
    if (eventId) query.set('eventId', eventId);
    return client.get<{ has_overlap: boolean }>(`/v1/me/hosting-venue-options/${encodeURIComponent(venueId)}/overlap?${query}`);
  },
  createHostedEvent: (body: HostedEventRequest, idempotencyKey: string) =>
    client.post<HostedEvent>('/v1/me/hosted-events', body, { idempotencyKey }),
  updateHostedEvent: (eventId: string, body: HostedEventRequest, etag: string, idempotencyKey: string) =>
    client.put<HostedEvent>(hostedPath(eventId), body, { idempotencyKey, headers: { 'If-Match': etag } }),
  publishHostedEvent: (eventId: string, etag: string, idempotencyKey: string) =>
    client.post<HostedEvent>(`${hostedPath(eventId)}/publish`, undefined, { idempotencyKey, headers: { 'If-Match': etag } }),
  // The guest's side. If-Match is the invitation's own e_tag.
  getEventInvitation: (eventId: string) => client.get<EventInvitation>(invitationPath(eventId)),
  answerEventInvitation: (eventId: string, accept: boolean, etag: string, idempotencyKey: string) =>
    client.post<EventInvitation>(`${invitationPath(eventId)}/${accept ? 'accept' : 'decline'}`, undefined, { idempotencyKey, headers: { 'If-Match': etag } }),
  getHostedEventDashboard: (eventId: string) => client.get<HostedEventDashboard>(`${hostedPath(eventId)}/dashboard`),
  // If-Match is the event's e_tag. Core notifies each new invitee.
  inviteToHostedEvent: (eventId: string, memberIds: string[], etag: string, idempotencyKey: string) =>
    client.post<EventInvitation[]>(`${hostedPath(eventId)}/invitations`, { member_ids: memberIds }, { idempotencyKey, headers: { 'If-Match': etag } }),
  cancelHostedEvent: (eventId: string, etag: string, idempotencyKey: string) =>
    client.post<HostedEvent>(`${hostedPath(eventId)}/cancel`, undefined, { idempotencyKey, headers: { 'If-Match': etag } }),
  getVenues: () => client.get<VenueSummary[]>('/v1/venues'),
  getVenue: (venueId: string) => client.get<VenueDetail>(`/v1/venues/${encodeURIComponent(venueId)}`),
  getCommitQuota: (eventId: string) =>
    client.get<CommitQuota>(`/v1/events/${encodeURIComponent(eventId)}/commits/quota`),
  getMeetingSpots: (eventId: string) =>
    client.get<MeetingSpot[]>(`/v1/events/${encodeURIComponent(eventId)}/meeting-spots`),
  getIncomingCommits: inbox.read,
  getOutgoingCommits: sent.read,
  acceptCommit: (requestId: string, options?: RequestOptions) =>
    client.patch<AcceptCommitResponse>(`/v1/connection-requests/${encodeURIComponent(requestId)}`, { decision: 'ACCEPT' }, options).then(value => { inbox.invalidate(); return value; }),
  // SAF-01 by request ID: the sender of a Commit sent to me stays anonymous.
  // Report: 201 (never names them), 409 REPORT_ALREADY_OPEN. Block: 204, also
  // when already blocked; a pending Commit is declined silently. Both 404
  // COMMIT_NOT_FOUND for anyone but the recipient.
  reportCommitSender: (requestId: string, body: Pick<MemberReportRequest, 'category' | 'description'>) =>
    client.post<MemberReportResponse>(`/v1/me/commits/incoming/${encodeURIComponent(requestId)}/report`, body),
  blockCommitSender: (requestId: string) => client.post<void>(`/v1/me/commits/incoming/${encodeURIComponent(requestId)}/block`).then(value => { inbox.invalidate(); return value; }),
  // 204, nothing changes for the sender.
  declineCommit: (requestId: string, options?: RequestOptions) =>
    client.patch<void>(`/v1/connection-requests/${encodeURIComponent(requestId)}`, { decision: 'DECLINE' }, options).then(value => { inbox.invalidate(); return value; }),
  // Accepted Commits become conversations; meetings read their plan and names.
  // Confirmed relationships (an accepted Commit creates one).
  getConnections: () => cached('connections', () => client.get<Connection[]>('/v1/connections')),
  // Straight from Ol-ga, never the saved copy: for checks that must know it answered.
  getConnectionsFresh: () => client.get<Connection[]>('/v1/connections'),
  getMeetings: () => cached('meetings', () => client.get<MeetingPage>('/v1/conversations?limit=50')),

  // Nearby: a plain connection request (no event). A pending request between
  // the same two members is returned rather than duplicated.
  nearbyDecisions: (ids: string[]) =>
    client.get<NearbyDecision[]>('/v1/me/nearby-requests?' +
      ids.map(id => 'request_id=' + encodeURIComponent(id)).join('&'), { timeoutMs: 10000 }),
  checkNearbyDelivery: (requestId: string, nearbyId: string, peerId: string, kind: 'commit' | 'accept' | 'name') =>
    client.get<{ allowed: boolean }>(
      '/v1/connection-requests/' + encodeURIComponent(requestId) + '/nearby-delivery?nearby_id=' +
        encodeURIComponent(nearbyId) + '&peer_id=' + encodeURIComponent(peerId) + '&kind=' + kind,
      { timeoutMs: 5000 }
    ),
  sendConnectionRequest: (body: ConnectionRequestCreate, options?: RequestOptions) =>
    client.post<ConnectionRequestResponse>('/v1/connection-requests', body, options),
  // This member's change feed (requests sent to them, new connections).
  getChanges: (cursor?: string) =>
    client.get<SyncPage>(`/v1/sync/changes?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),

  // Chat. Writes take an Idempotency-Key per action; pass the same one when
  // retrying that action.
  // The first page is kept on the phone for when there's no network.
  listConversations: (cursor?: string, limit = 20) => {
    const load = () =>
      client.get<ConversationPage>(`/v1/conversations?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    return cursor ? load() : cached('conversations', load, `limit-${limit}`);
  },
  getConversation: (conversationId: string, options?: RequestOptions) => client.get<Conversation>(conversationPath(conversationId), options),
  // Forward sync for messages newer than the last fetched sequence.
  listMessages: (conversationId: string, after: number, limit: number, options?: RequestOptions) =>
    client.get<ChatMessage[]>(`${conversationPath(conversationId)}/messages?after=${after}&limit=${limit}`, options),
  listMessageHistory: (conversationId: string, limit: number, cursor?: string, options?: RequestOptions) =>
    client.get<MessageHistoryPage>(`${conversationPath(conversationId)}/messages/history?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, options),
  sendMessage: (conversationId: string, body: SendMessageRequest, options?: RequestOptions) =>
    client.post<ChatMessage>(`${conversationPath(conversationId)}/messages`, body, options),
  // Marks the other member's messages up to and including this one as read.
  markConversationRead: (conversationId: string, lastReadMessageId: string) =>
    client.post<Conversation>(`${conversationPath(conversationId)}/read`, { last_read_message_id: lastReadMessageId }),
  // Tells the sender their message reached this phone (delivered ticks).
  saveReceipt: (messageId: string, body: MessageReceiptRequest, options?: RequestOptions) =>
    client.put<void>(`${messagePath(messageId)}/receipt`, body, options),
  // null unmutes.
  muteConversation: (conversationId: string, mutedUntil: string | null) =>
    client.put<Conversation>(`${conversationPath(conversationId)}/mute`, { muted_until: mutedUntil }),
  // Sender only; soft delete (the message stays, without a body).
  deleteMessage: (messageId: string, options?: RequestOptions) => client.del<void>(messagePath(messageId), options),
  reportMessage: (messageId: string, body: MessageReportRequest) =>
    client.post<MessageReportResponse>(`${messagePath(messageId)}/report`, body),
  // "I'm typing" (202), at most every 3 s. No Idempotency-Key, by contract.
  sendTyping: (conversationId: string) =>
    client.post<void>(`${conversationPath(conversationId)}/typing`, undefined, { idempotencyKey: null, timeoutMs: 10000 }),
  blockMember: (memberId: string) => client.post<void>('/v1/members/block', { member_id: memberId }),
  reportMember: (memberId: string, body: MemberReportRequest) =>
    client.post<MemberReportResponse>(`/v1/members/${encodeURIComponent(memberId)}/report`, body),
  listBlockedMembers: () => client.get<BlockedMember[]>('/v1/me/blocks'),
  // 404 BLOCK_NOT_FOUND: not blocked (any more).
  unblockMember: (memberId: string) => client.del<void>(`/v1/members/block/${encodeURIComponent(memberId)}`),

  // Where this member's chat events come from (Azure SignalR) and a
  // short-lived token for it. The caller is identified by the application session.
  negotiateChatRealtime: () =>
    client.post<{ url: string; accessToken: string }>('/v1/realtime/chat/negotiate?negotiateVersion=1'),
  // This phone, registered on sign-in and removed on sign-out.
  registerDevice: (deviceId: string, body: DeviceRegistrationRequest) =>
    client.put<Device>(`/v1/me/devices/${encodeURIComponent(deviceId)}`, body),
  removeDevice: (deviceId: string, options?: RequestOptions) =>
    client.del<void>(`/v1/me/devices/${encodeURIComponent(deviceId)}`, options),

  // The member bearer stops working on deactivation. This separate capability
  // can only confirm acceptance of the matching request, never access the account.
  checkDeletionReceipt: async (key: string, secret: string) => {
    const response = await client.send<void>('GET', '/v1/auth/deletion-receipt', undefined, {
      headers: { Authorization: `DeletionReceipt ${secret}`, 'Idempotency-Key': key },
      timeoutMs: 5000,
    });
    return response.status === 204;
  },

  // Files a request to delete this member's account (202). Pass the same
  // idempotencyKey when retrying the same request.
  requestAccountDeletion: async (proof: PrivacyRequestCreate['proof'], options: RequestOptions) => {
    const { status, data, headers } = await client.send<PrivacyRequestResponse>('POST', '/v1/me/privacy-requests',
      { request_type: 'DELETE', confirmed: true, proof } satisfies PrivacyRequestCreate, options);
    // Only a confirmed deletion receipt permits local cleanup and a success notice.
    if (status !== 202 || data?.request_type !== 'DELETE' || data.status !== 'PROCESSING' ||
        typeof data.privacy_request_id !== 'string' || !data.privacy_request_id.trim()) {
      throw new ApiError(status, INVALID_RESPONSE, 'Could not confirm account deletion.', headers.get('X-Correlation-Id') ?? undefined);
    }
    return data;
  },
};
