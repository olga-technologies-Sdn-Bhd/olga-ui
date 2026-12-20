// Member-authored WANT and OFFER use the same limits as the NLP API.
export const INTENT_TEXT_MIN = 50;
export const INTENT_TEXT_MAX = 1000;
export const INTENT_TEXT_RAW_MAX = 4000;

// Match .NET whitespace handling, and count UTF-16 code units like the API.
export function normalizeIntentText(value: string): string {
  return value.replace(/[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g, ' ').replace(/^ | $/g, '');
}

export function cleanIntentText(value: string): string | null {
  const text = normalizeIntentText(value);
  return value.length <= INTENT_TEXT_RAW_MAX && text.length >= INTENT_TEXT_MIN && text.length <= INTENT_TEXT_MAX ? text : null;
}

export function intentLengthMessage(value: string): string {
  const length = normalizeIntentText(value).length;
  if (value.length > INTENT_TEXT_RAW_MAX) return 'Remove extra spaces or shorten your description.';
  if (length < INTENT_TEXT_MIN) {
    const remaining = INTENT_TEXT_MIN - length;
    return `Add ${remaining} more character${remaining === 1 ? '' : 's'} (minimum ${INTENT_TEXT_MIN}).`;
  }
  if (length > INTENT_TEXT_MAX) {
    const excess = length - INTENT_TEXT_MAX;
    return `Remove ${excess} character${excess === 1 ? '' : 's'}.`;
  }
  return '50–1,000 characters';
}

// A profile is the source of the optional offer used by general and event matching.
export function profileOfferText(headline?: string | null, summary?: string | null): string | null {
  const combined = [headline, summary].filter((value) => value?.trim()).join('. ');
  return cleanIntentText(combined) ?? cleanIntentText(summary ?? '') ?? cleanIntentText(headline ?? '');
}
