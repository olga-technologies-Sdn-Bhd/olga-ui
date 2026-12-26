import type { SciContact } from '../api/types';
import type { ThemeColors } from '../theme/colors';

// The four circles of the 150 (Core's layer_code), innermost first.
export type LayerKey = 'STRATEGIC_PARTNERS' | 'DEAL_PARTNERS' | 'VERIFIED_COLLABORATORS' | 'ACTIVE_NETWORK';

export const LAYERS: { key: LayerKey; label: string; size: number }[] = [
  { key: 'STRATEGIC_PARTNERS', label: 'Strategic', size: 5 },
  { key: 'DEAL_PARTNERS', label: 'Deal', size: 15 },
  { key: 'VERIFIED_COLLABORATORS', label: 'Verified', size: 50 },
  { key: 'ACTIVE_NETWORK', label: 'Active', size: 150 },
];

export const layerOf = (c: SciContact): (typeof LAYERS)[number] | undefined => LAYERS.find((l) => l.key === c.layer_code);

export function layerColor(key: LayerKey, colors: ThemeColors): string {
  switch (key) {
    case 'STRATEGIC_PARTNERS':
      return colors.onTintAmber;
    case 'DEAL_PARTNERS':
      // Fixed blue: the accent can be any colour the member picks.
      return '#1D9BF0';
    case 'VERIFIED_COLLABORATORS':
      return colors.positive;
    default:
      return colors.muted;
  }
}

// Membership comes from Core. A relationship layer must not hide an estimate.
export function sciContactTag(c: SciContact): string | null {
  const layer = layerOf(c);
  if (layer) return `${layer.label} ${layer.size}${c.is_estimated ? ' · Estimated' : ''}`;
  if (c.is_estimated && c.counts_in_sci) return 'Connected · Estimated';
  return statusTag(c);
}

// The quiet tag under a name when the person sits in no circle yet.
export function statusTag(c: SciContact): string | null {
  if (c.band === 'WAITLIST') return 'Highly matched';
  if (c.is_estimated || c.lifecycle_state === 'ESTIMATED') return 'Estimated';
  if (c.lifecycle_state === 'INVITED') return 'Invited';
  if (c.lifecycle_state === 'REQUEST_PENDING') return 'Pending';
  if (c.lifecycle_state === 'JOINED' || c.lifecycle_state === 'CONNECTED') return 'On Ol-ga';
  return null;
}
