import { MATCH_LIMIT, MATCH_POLL_INTERVAL_MS, MATCH_POLL_TIMEOUT_MS, MATCH_SEARCH_TIMEOUT_MS, NLP_TIMEOUT_MS } from '../config/env';
import { cleanIntentText, profileOfferText } from '../utils/intentText';
import { ApiError, getMemberId, newIdempotencyKey, REQUEST_CANCELLED, TIMEOUT, withRetries, type RequestOptions } from './client';
import { coreApi } from './core';
import { intentIdFor, MatchCandidate, nlpApi } from './nlp';
import type { LiveStatus, Profile, UpsertIntentRequest } from './types';

export type MatchCard = { match: MatchCandidate; profile?: Profile };

// Why matching couldn't produce a list, in terms the screen can show.
export type MatchingFailure =
  | 'INTENT_HAS_PII' // ask the user to remove personal details from the intent
  | 'WANT_TEXT_LENGTH_INVALID'
  | 'INTENT_FAILED' // intent couldn't be processed: ask the user to rephrase
  | 'MATCHING_FAILED' // match request FAILED server-side
  | 'TIMED_OUT' // still processing after MATCH_POLL_TIMEOUT_MS
  | 'CONSENT_DENIED'; // the member declined MATCHING consent: don't call NLP

export class MatchingError extends Error {
  reason: MatchingFailure;
  correlationId?: string;
  constructor(reason: MatchingFailure, correlationId?: string) {
    super(reason);
    this.name = 'MatchingError';
    this.reason = reason;
    this.correlationId = correlationId;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Polls fn until done() or the deadline passes.
async function pollUntil<T>(fn: () => Promise<T>, done: (value: T) => boolean, deadline: number): Promise<T> {
  for (;;) {
    if (Date.now() >= deadline) throw new MatchingError('TIMED_OUT');
    const value = await fn();
    if (done(value) || Date.now() >= deadline) return value;
    await sleep(Math.min(MATCH_POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())));
  }
}

// General matching: people worth meeting anywhere, not at one event. The
// NLP API's built-in context; event intents and general ones never match
// each other.
export const GENERAL_CONTEXT = 'GENERAL';
// Go Live > Anywhere shares general intents until their expires_at.
// Stopping uses a server operation; STOP_AFTER_MS is only for draft intents.
export function liveMinutes(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 5 && value <= 120 ? value : 60;
}
const STOP_AFTER_MS = 60 * 1000;

type FindMatchesInput = {
  contextId: string; // the event_id, or GENERAL_CONTEXT
  expiresAt: string; // event intents expire with the event
  wantText: string; // what the member is looking for (Home "Your intent")
  // What the member offers, from their profile. Others' WANTs match against
  // it; without one this member can't show up in anyone's matches.
  offerText?: string;
  minMatchPercent?: number; // Filters "Minimum match"; omitted: the server's default
  // General: don't re-save an intent whose text hasn't changed and that
  // still has over half its time left without outlasting expiresAt (each
  // save is reprocessed, ~20 s on dev).
  prepareOnly?: boolean;
  keepUnchanged?: boolean;
  shareId?: string;
  onPublished?: (status: LiveStatus) => void;
  sharingVersion?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};

// The last version saved from this phone, per intent, sent as If-Match.
const etags = new Map<string, string>();

// POST /v1/intents. Intent IDs are stable per member/context/type, so a
// second save updates the existing intent, which needs its current version:
// 409 IF_MATCH_REQUIRED, 409 RESOURCE_VERSION_CONFLICT (a stale one, e.g.
// edited on another phone) or 412 -> read it and retry once.
async function saveIntent(body: UpsertIntentRequest, options?: RequestOptions) {
  const deadline = options?.timeoutMs === undefined ? undefined : Date.now() + options.timeoutMs;
  const remaining = (): RequestOptions | undefined => {
    if (deadline === undefined) return options;
    if (Date.now() >= deadline) throw new MatchingError('TIMED_OUT');
    return { ...options, timeoutMs: Math.max(1, deadline - Date.now()) };
  };
  let saved;
  try {
    saved = await nlpApi.createIntent(body, etags.get(body.intent_id), remaining());
  } catch (e) {
    const stale = e instanceof ApiError && (e.code === 'IF_MATCH_REQUIRED' || e.code === 'RESOURCE_VERSION_CONFLICT' || e.status === 412);
    if (!stale) throw e;
    const current = await nlpApi.getIntent(body.intent_id, remaining());
    saved = await nlpApi.createIntent(body, current.etag, remaining());
  }
  if (saved.etag) etags.set(body.intent_id, saved.etag);
  return saved;
}

// The saved intent when keepUnchanged applies, else null. 404: never saved.
async function unchangedIntent(body: UpsertIntentRequest, options?: RequestOptions) {
  try {
    const current = await nlpApi.getIntent(body.intent_id, options);
    if (current.etag) etags.set(body.intent_id, current.etag);
    const now = Date.now();
    const saved = new Date(current.expires_at).getTime();
    const wanted = new Date(body.expires_at).getTime();
    const fits = saved <= wanted + STOP_AFTER_MS && saved - now > (wanted - now) / 2;
    return current.original_text === body.text && (current.offering_id ?? undefined) === body.offering_id &&
      (current.industry ?? undefined) === body.industry && (current.geography ?? undefined) === body.geography &&
      (current.buyer_industries ?? undefined) === body.buyer_industries &&
      current.status === 'MATCH_READY' && fits ? current : null;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'INTENT_NOT_FOUND') return null;
    throw e;
  }
}

async function readGeneral(type: 'WANT' | 'OFFER') {
  try {
    const intent = await nlpApi.getIntent(intentIdFor(GENERAL_CONTEXT, type));
    if (intent.etag) etags.set(intent.intent_id, intent.etag);
    return intent;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'INTENT_NOT_FOUND') return undefined;
    throw e;
  }
}

// The text may be a draft. Core is authoritative for sharing and expiry.
export async function loadGeneralIntents(): Promise<{ want?: string }> {
  const want = await readGeneral('WANT');
  return { want: want?.original_text };
}

// Saves who the member wants to meet (from the sign-up chat) as their
// general WANT without sharing it: it expires within the stop window, so it
// isn't matched until they Go Live, and loadGeneralIntents still returns it.
export async function saveIntentText(text: string) {
  const clean = cleanIntentText(text);
  if (!clean) throw new MatchingError('WANT_TEXT_LENGTH_INVALID');
  const expires_at = new Date(Date.now() + STOP_AFTER_MS).toISOString();
  await saveIntent({ intent_id: intentIdFor(GENERAL_CONTEXT, 'WANT'), context_id: GENERAL_CONTEXT, intent_type: 'WANT', text: clean, expires_at });
}

// A failed retry keeps its key, so replay cannot stop a later sharing session.
// Never adopt the identity of a replacement share from a refresh during Stop.
export function checkSharingTarget(target: string | undefined, status: LiveStatus) {
  if (!status.e_tag || (status.general_until && (!target || status.general_share_id !== target))) {
    throw new ApiError(409, 'SHARING_CHANGED', 'Sharing changed. Review the current session before stopping.');
  }
}

let stopKey: { memberId: string | null; key: string; version?: string } | undefined;
export async function stopGeneralSharing(version?: string) {
  const memberId = getMemberId();
  if (!stopKey || stopKey.memberId !== memberId || stopKey.version !== version) stopKey = { memberId, key: newIdempotencyKey(), version };
  const action = stopKey;
  await withRetries(timeoutMs => {
    if (getMemberId() !== memberId) throw new ApiError(0, REQUEST_CANCELLED, 'Session changed');
    return nlpApi.stopGeneralSharing({ idempotencyKey: action.key, timeoutMs,
      headers: version ? { 'If-Match': version } : undefined });
  }, [10000, NLP_TIMEOUT_MS], 2000);
  if (action === stopKey) stopKey = undefined;
}

// Phase 1 matching flow (Docs/Phase 1 API Handoff.md §10-§11):
//   1. Save the member's WANT intent for the event, or GENERAL (POST /v1/intents,
//      deterministic intent_id so re-saving updates it). 202 -> poll
//      GET /v1/intents/{id} until MATCH_READY.
//   2. POST /v1/match-requests (request_id omitted: the Idempotency-Key is
//      used). Not COMPLETED -> poll GET /v1/match-requests/{id}.
//   3. Load each matched member's profile for the cards (GET /v1/members/{id});
//      a failed lookup just shows the generic card.
// Throws MatchingError for the cases above, ApiError for anything else.
export async function findMatches(input: FindMatchesInput): Promise<MatchCard[]> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (input.signal?.aborted) throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
  if (input.contextId === GENERAL_CONTEXT) stopKey = undefined;
  input.signal?.addEventListener('abort', cancel);
  const deadline = Date.now() + (input.timeoutMs ?? MATCH_SEARCH_TIMEOUT_MS);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, deadline - Date.now()));
  const check = () => {
    if (input.signal?.aborted) throw new ApiError(0, REQUEST_CANCELLED, 'Request cancelled');
    if (timedOut || Date.now() >= deadline) throw new MatchingError('TIMED_OUT');
  };
  const options = (write = false, until = deadline): RequestOptions => {
    check();
    // Writes may already have committed. Core and NLP check the sharing version.
    return { signal: write ? undefined : controller.signal, timeoutMs: Math.max(1, Math.min(NLP_TIMEOUT_MS, Math.min(until, deadline) - Date.now())) };
  };
  try {
    const result = await performFindMatches(input, options, check, deadline);
    check();
    return result;
  } catch (e) {
    check();
    if (e instanceof ApiError && e.code === TIMEOUT) throw new MatchingError('TIMED_OUT');
    throw e;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', cancel);
  }
}

async function performFindMatches(
  { contextId, expiresAt, wantText, offerText, minMatchPercent, keepUnchanged, prepareOnly, sharingVersion, shareId, onPublished }: FindMatchesInput,
  options: (write?: boolean, until?: number) => RequestOptions,
  check: () => void,
  searchDeadline: number,
): Promise<MatchCard[]> {
  const cleanWant = cleanIntentText(wantText);
  if (!cleanWant) throw new MatchingError('WANT_TEXT_LENGTH_INVALID');
  const profile = await coreApi.getMyProfile(options()).catch(() => null);
  check();
  const offeringText = offerText ?? profileOfferText(profile?.headline, profile?.professional_summary);
  const cleanOffer = offeringText ? cleanIntentText(offeringText) : null;
  const intentId = intentIdFor(contextId, 'WANT');
  const save = async (body: UpsertIntentRequest) => {
    check();
    const unchanged = keepUnchanged && await unchangedIntent(body, options());
    const saved = unchanged || await saveIntent({ ...body, sharing_version: sharingVersion }, options(true));
    check();
    return saved;
  };

  // 0. Offer (best effort): it only affects other members' matches, so a
  // failure here must not stop this member's own matching.
  if (cleanOffer) {
    try {
      await save({
        intent_id: intentIdFor(contextId, 'OFFER'),
        context_id: contextId,
        intent_type: 'OFFER',
        text: cleanOffer,
        expires_at: expiresAt,
      });
    } catch (e) {
      check();
      console.warn(`Offer intent not saved (${e instanceof ApiError ? e.code : 'error'})`);
    }
  }

  // Publish confirmed offerings independently. The server validates each against the current profile
  // and collapses multiple offering hits to one member.
  const offerings = profile?.offerings ?? [];
  const sharingOfferings: PromiseSettledResult<void>[] = [];
  for (let i = 0; i < offerings.length; i += 3) {
    check();
    sharingOfferings.push(...await Promise.allSettled(offerings.slice(i, i + 3).map(async offering => {
      const description = cleanIntentText(offering.description);
      if (!description) return;
      await save({
        intent_id: intentIdFor(contextId, 'OFFER', undefined, offering.offering_id),
        context_id: contextId, intent_type: 'OFFER', offering_id: offering.offering_id,
        text: description, expires_at: expiresAt,
        industry: offering.industry,
        buyer_industries: offering.buyer_industries,
        geography: offering.markets?.[0] ?? offering.target_markets?.[0],
      });
    })));
  }

  check();
  if (sharingOfferings.some(result => result.status === 'rejected')) console.warn('Some offering intents could not be shared');

  // 1. Intent
  const saved = await save({
    intent_id: intentId,
    context_id: contextId,
    intent_type: 'WANT',
    text: cleanWant,
    expires_at: expiresAt,
    geography: contextId === GENERAL_CONTEXT ? profile?.professional_details?.target_markets?.[0] : undefined,
  });
  if (saved.contains_pii) throw new MatchingError('INTENT_HAS_PII');
  const deadline = Math.min(searchDeadline, Date.now() + MATCH_POLL_TIMEOUT_MS);
  let status = saved.status;
  if (status !== 'MATCH_READY' && status !== 'FAILED') {
    const intent = await pollUntil(
      () => nlpApi.getIntent(intentId, options(false, deadline)),
      (i) => i.status === 'MATCH_READY' || i.status === 'FAILED',
      deadline
    );
    if (intent.contains_pii) throw new MatchingError('INTENT_HAS_PII');
    status = intent.status;
  }
  if (status === 'FAILED') throw new MatchingError('INTENT_FAILED');
  if (status !== 'MATCH_READY') throw new MatchingError('TIMED_OUT');

  check();
  if (prepareOnly) return [];
  // Publish only a ready WANT, using the version captured before writing.
  if (contextId === GENERAL_CONTEXT && sharingVersion) {
    const published = await coreApi.publishSharing(intentId, expiresAt, sharingVersion, options(true), shareId);
    check();
    onPublished?.(published);
  }
  // 2. Match request
  const started = await nlpApi.requestMatches({
    intent_id: intentId,
    context_id: contextId,
    limit: MATCH_LIMIT,
    ...(minMatchPercent === undefined ? {} : { options: { threshold: minMatchPercent / 100 } }),
  }, options());
  let matches = started.matches ?? [];
  if (started.status !== 'COMPLETED') {
    if (started.status === 'FAILED') throw new MatchingError('MATCHING_FAILED');
    const result = await pollUntil(
      () => nlpApi.getMatchRequest(started.request_id, options(false, deadline)),
      (r) => r.status === 'COMPLETED' || r.status === 'FAILED',
      deadline
    );
    if (result.status === 'FAILED') {
      console.warn(`Match request failed (${result.error_code ?? 'unknown'}), request_id=${started.request_id}`);
      throw new MatchingError('MATCHING_FAILED');
    }
    if (result.status !== 'COMPLETED') throw new MatchingError('TIMED_OUT');
    matches = result.matches ?? [];
  }

  // 3. Profiles for the cards (best effort, in parallel)
  const sorted = [...matches].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const profiles: (Profile | undefined)[] = [];
  for (let i = 0; i < sorted.length; i += 3) {
    check();
    profiles.push(...await Promise.all(sorted.slice(i, i + 3).map((m) =>
      coreApi.getMember(m.member_id, options()).catch(() => undefined))));
  }
  check();
  return sorted.map((match, i) => ({ match, profile: profiles[i] }));
}
