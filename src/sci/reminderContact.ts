import { coreApi } from '../api/core';
import type { SciContact } from '../api/types';

// Reminders store a snapshot. Only the original link (or a temporary member
// key from the member profile) identifies the person. Never match by name.
export async function refreshReminderContact(saved: SciContact): Promise<SciContact | null> {
  if (!saved.link_id) return null;
  const member = saved.contact_member_id;
  const temporary = !!member && saved.link_id === 'member:' + member;
  const page = await coreApi.getSciContacts(temporary
    ? { contact_member_id: member, limit: 1 }
    : { link_id: saved.link_id, limit: 1 });
  const duplicate = !member && page.resolved_from_link_id === saved.link_id && page.items.length === 1;
  const current = page.items.find(item => {
    if (temporary || duplicate) {
      return !!item.contact_member_id && (duplicate || item.contact_member_id === member)
        && item.lifecycle_state === 'CONNECTED' && item.projection_state === 'ACTIVE';
    }
    return item.link_id === saved.link_id && (!member || !item.contact_member_id || item.contact_member_id === member);
  });
  if (!current) return null;
  // Private notes and due dates still belong to the original reminder key.
  return current.link_id === saved.link_id ? current : { ...current, link_id: saved.link_id };
}

// Keep local notes accessible while the current relationship is unknown.
export function unavailableReminderContact(saved: SciContact): SciContact {
  return {
    link_id: saved.link_id, label: saved.label, lifecycle_state: 'UNKNOWN',
    score: null, band: 'REPOSITORY', projection_state: 'UNAVAILABLE',
    is_estimated: false, counts_in_sci: false, counts_in_potential: false,
    outcome_points: 0, tie_strength: 0, projection_version: 0, as_of: '',
  };
}
