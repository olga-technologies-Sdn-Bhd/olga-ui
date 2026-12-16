import { CORE_API_URL } from '../config/env';
import { imageHeaders } from './client';

// A venue's approved photo (GET /v1/venues/{id}/image), or null when there is
// none or it can't be loaded. Core marks it no-store, so it's read into memory
// and never saved.
export async function fetchVenuePhoto(venueId: string, signal?: AbortSignal): Promise<Response | null> {
  const url = `${CORE_API_URL}/v1/venues/${encodeURIComponent(venueId)}/image`;
  const { Authorization, ...memberOnly } = imageHeaders();
  // Dev accepts X-Member-Id only when no token is sent. Elsewhere Core asks
  // for a token, so a 401 is tried again with it.
  let res = await fetch(url, { headers: memberOnly, signal });
  if (res.status === 401 && Authorization) res = await fetch(url, { headers: { ...memberOnly, Authorization }, signal });
  return res.ok ? res : null;
}

export async function loadVenuePhoto(venueId: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await fetchVenuePhoto(venueId, signal);
    if (!res) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}
