import { ApiError } from '../api/client';
import type { PrimaryIntentPreview, VentureIntentSetRequest } from '../api/types';
import { newId } from './ids';
import { connectionProblem, GENERIC_PROBLEM } from './problems';

export { cleanIntentText, INTENT_TEXT_MIN, INTENT_TEXT_MAX } from '../utils/intentText';

// The primary intent: what a business offers and wants, with tags. The member
// always previews it before it is saved. The preview's values go back unchanged.

// The contract allows 1–50 distinct tags of at most 64 characters each.
export const MAX_TAGS = 50;
export const TAG_MAX = 64;

// The contract requires expires_at but defines no expiry for a primary intent;
// a year is its own example. Backend/product still has to confirm this.
export const INTENT_VALID_DAYS = 365;

// Tags as the member typed them: trimmed, no blanks, no repeats (any case).
export function cleanTags(input: string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of input) {
    const tag = raw.trim().replace(/\s+/g, ' ').slice(0, TAG_MAX);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length === MAX_TAGS) break;
  }
  return tags;
}

// ISO 8601 in UTC with no fractions, like 2027-11-22T10:00:00Z.
export function expiresAt(now: number, days = INTENT_VALID_DAYS): string {
  return new Date(now + days * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// Every new save gets its own set, offer and want IDs: the backend cannot bind a
// set that reuses an earlier offer or want. The set ID is also the request's key,
// so a retry sends the very same request again.
export function buildIntentSet(
  ventureId: string,
  offerText: string,
  wantText: string,
  preview: PrimaryIntentPreview,
  now = Date.now()
): VentureIntentSetRequest {
  return {
    intent_set_id: newId('intentset', now),
    venture_id: ventureId,
    offer_intent_id: newId('intent_offer', now),
    want_intent_id: newId('intent_want', now),
    offer_text: offerText,
    want_text: wantText,
    expires_at: expiresAt(now),
    structured_intent: { tags: preview.canonical_tags },
    tags: preview.canonical_tags,
    tag_fingerprint: preview.tag_fingerprint,
    previewed_at: preview.previewed_at,
  };
}

// What was saved last, kept on the phone: the contract has no call that returns
// the whole current intent, so this is how the form comes back.
export type SavedIntentSet = {
  venture_id: string;
  offer_text: string;
  want_text: string;
  tags: string[];
};

export function previewProblem(error: unknown): string {
  if (error instanceof ApiError && error.code === 'OFFER_TEXT_LENGTH_INVALID') return 'Describe what you offer in 50–1,000 characters.';
  if (error instanceof ApiError && error.code === 'WANT_TEXT_LENGTH_INVALID') return 'Describe what you’re looking for in 50–1,000 characters.';
  if (error instanceof ApiError && (error.status === 400 || error.code === 'VALIDATION_FAILED')) {
    return 'Please check your offer, want and tags, then try again.';
  }
  return connectionProblem(error) ?? GENERIC_PROBLEM;
}

// A second change of tags within 24 hours is RESOURCE_STATE_CONFLICT: the current
// intent stays, and the server decides when it can be changed (never worked out
// here). Any other 409, e.g. VENTURE_INTENT_BIND_FAILED, is a plain save error.
export function intentProblem(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RESOURCE_STATE_CONFLICT') {
      return 'Your tags were changed recently, so they can’t be changed again yet. Your current offer and want are unchanged. Try again in 24 hours.';
    }
    if (error.code === 'OFFER_TEXT_LENGTH_INVALID' || error.code === 'WANT_TEXT_LENGTH_INVALID') return previewProblem(error);
    if (error.status === 400) return 'Please check what you wrote and try again.';
    if (error.status === 404) return "We couldn't find your business. Go back and save it first.";
  }
  return connectionProblem(error) ?? GENERIC_PROBLEM;
}
