// What a phone shares with Ol-ga phones near it while its member is available
// nearby. Never the name: that's revealed only when a Commit is accepted.
// Keys are short because a card must fit in 512 bytes.
export type NearbyCard = {
  v: 1;
  m: string; // member ID: opaque, needed so a Commit can be saved to Ol-ga later
  h: string; // headline (their role)
  r?: string; // role category
  w: string; // what they're looking for (intent)
  o?: string; // what they offer (headline and summary), for scoring
  i: string; // avatar initials, from the headline
  k?: string; // public chat key (X25519, base64): only connected members use it
};

export type NearbyPerson = {
  token: string; // their Bluetooth session code
  card: NearbyCard;
  rssi: number;
  lastSeenAt: number;
  score: number; // 0-1
  // estimate: worked out on this phone from the texts (works offline);
  // ol-ga: Ol-ga's matching (NLP score-pair), once either phone is online.
  scoreSource: 'estimate' | 'ol-ga';
};

export type NearbyRequestStatus = 'pending' | 'accepted' | 'declined' | 'closed';

export function nearbyFailure({ sync, status }: Pick<NearbyRequest, 'sync' | 'status'>): string | null {
  if (sync.outcome === 'already-connected') return 'You were already connected on Ol-ga.';
  if (sync.outcome === 'existing-request') return 'An existing request is already in Chat. Review it there.';
  if (sync.outcome === 'not-allowed' || (sync.done && !sync.outcome && status !== 'declined')) return 'This request is no longer available.';
  return null;
}

// Local readiness is necessary, but never authorizes a Bluetooth send by itself.
export function canExchangeNearby(r: Pick<NearbyRequest, 'sync' | 'status' | 'direction'>): boolean {
  if (!r.sync.serverRequestId || nearbyFailure(r) || r.status === 'declined') return false;
  if (r.status === 'accepted') return !!r.sync.done && r.sync.outcome === 'connected';
  return !r.sync.done && r.direction === 'out' && !!r.sync.created;
}

export function awaitingNearbyConfirmation(r: Pick<NearbyRequest, 'sync' | 'status'>): boolean {
  return r.status === 'accepted' && !r.sync.done;
}

export async function deliverIfAuthorized(
  check: () => Promise<{ allowed: boolean }>,
  stillCurrent: () => boolean,
  send: () => Promise<unknown>
): Promise<boolean> {
  const grant = await check();
  if (grant.allowed !== true || !stillCurrent()) return false;
  await send();
  return true;
}

export type NearbyDecision = {
  request_id: string;
  nearby_id?: string | null;
  status: 'PENDING' | 'CONNECTED' | 'CLOSED' | 'UNAVAILABLE';
  display_name?: string | null;
};

// Only a complete, authenticated result for this incoming request may
// supersede a local decision. Absence from an inbox page proves nothing.
export function reconcileIncoming(r: NearbyRequest, decision?: NearbyDecision): NearbyRequest | null {
  if (!decision || r.direction !== 'in' || r.sync.done ||
      !r.sync.serverRequestId || r.sync.serverRequestId !== decision.request_id) return r;
  if (decision.nearby_id && decision.nearby_id !== r.id) return null;
  if (decision.status === 'UNAVAILABLE') return null;
  if (decision.status === 'CLOSED') return {
    ...r, status: 'closed', delivered: true, peerName: undefined,
    sync: { ...r.sync, done: true, outcome: 'not-allowed' },
  };
  if (decision.status !== 'CONNECTED') return r;
  return {
    ...r,
    status: 'accepted',
    respondedAt: r.respondedAt ?? Date.now(),
    peerName: decision.display_name ?? undefined,
    delivered: true,
    sync: { ...r.sync, done: true, decided: true, outcome: 'connected' },
  };
}

// A cached page can outlive a decision. Once paired, only the exact request is a duplicate.
export function nearbyInbox(requests: readonly NearbyRequest[]) {
  const inbound = requests.filter(r => r.direction === 'in');
  const ids = new Set(inbound.filter(r => !r.sync.done || r.status === 'closed' ||
    r.sync.decided || r.sync.outcome === 'connected').map(r => r.sync.serverRequestId));
  const unpaired = new Set(inbound.filter(r => !r.sync.done && !r.sync.serverRequestId).map(r => r.id));
  return {
    nearby: inbound.filter(r => !r.sync.done && r.status === 'pending'),
    showServer: (row: { request_id: string; nearby_id?: string | null }) =>
      !ids.has(row.request_id) && !(row.nearby_id && unpaired.has(row.nearby_id)),
  };
}

export type NearbyRequest = {
  id: string; // also the Idempotency-Key when it's saved to Ol-ga
  direction: 'out' | 'in';
  peer: NearbyCard;
  createdAt: number;
  status: NearbyRequestStatus;
  respondedAt?: number;
  peerName?: string; // once accepted
  // out: the Commit reached their phone; in: our answer reached theirs.
  delivered: boolean;
  // We've told them our name after an accept (out: sent; in: received).
  nameShared?: boolean;
  sync: {
    created?: boolean; // out: Ol-ga has the request
    serverRequestId?: string;
    decided?: boolean; // in: Ol-ga has our answer
    done?: boolean; // nothing left to save
    outcome?: 'connected' | 'already-connected' | 'existing-request' | 'not-allowed';
  };
};

// What phones write to each other's inbox.
export type NearbyMessage =
  | { v: 1; t: 'commit'; id: string; from: NearbyCard }
  | { v: 1; t: 'accept'; id: string; from: string; name?: string }
  | { v: 1; t: 'decline'; id: string; from: string }
  | { v: 1; t: 'name'; id: string; from: string; name: string };
