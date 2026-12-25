// Foreground delivery can repeat even with server deduplication. Bound memory
// and scope keys to the signed-in member so account changes do not collide.
const seen = new Set<string>();
const MAX_SEEN = 500;

export function claimChatAlert(memberId: string | null | undefined, messageId: string): boolean {
  if (!memberId) return false;
  const key = JSON.stringify([memberId, messageId]);
  if (seen.has(key)) return false;
  seen.add(key);
  if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value as string);
  return true;
}
