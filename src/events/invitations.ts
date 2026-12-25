import type { EventInvitation, EventSummary } from '../api/types';

// Invitations from a member who hosts an event. GET /v1/events marks them with
// registration_status INVITED until the guest answers.

export function isInvited(event: Pick<EventSummary, 'registration_status' | 'ends_at'> & Partial<Pick<EventSummary, 'status'>>, now = Date.now()) {
  return event.status !== 'CANCELLED' && event.status !== 'COMPLETED' && event.registration_status === 'INVITED' && new Date(event.ends_at).getTime() > now;
}

type Api = {
  getEventInvitation: (eventId: string) => Promise<EventInvitation>;
  answerEventInvitation: (eventId: string, accept: boolean, etag: string, idempotencyKey: string) => Promise<EventInvitation>;
};

// Answers with the invitation's current e_tag. If it was already answered (on
// another phone, or a retry that had gone through), nothing is sent.
// keys keeps one Idempotency-Key per answer to this version, for retries.
export async function answerInvitation(api: Api, eventId: string, accept: boolean, keys: Map<string, string>, newKey: () => string) {
  const current = await api.getEventInvitation(eventId);
  if (current.status !== 'INVITED') return current.status;
  const id = `${eventId}:${accept}:${current.e_tag}`;
  const key = keys.get(id) ?? newKey();
  keys.set(id, key);
  const answered = await api.answerEventInvitation(eventId, accept, current.e_tag, key);
  keys.delete(id);
  return answered.status;
}
