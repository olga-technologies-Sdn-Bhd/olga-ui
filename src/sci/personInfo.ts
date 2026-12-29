import type { ProfileBody, RelationshipInteraction, SciContact, SciSummary } from '../api/types';
import { countOrNull, displayScore, formatCount, humanize, isHistory } from './score';

export function sciProgress(summary: SciSummary | null) {
  if (!summary || (summary.projection_status !== 'READY' && summary.published_projection_version == null)) return null;
  const count = countOrNull(summary.sci_count);
  const goal = countOrNull(summary.goal?.goal_value);
  if (count == null) return null;
  return 'Your SCI™ · ' + formatCount(count) + (goal && goal > 0 ? ' of ' + formatCount(goal) : '');
}

// Never infer membership from a discovery percentage or from acceptance alone.
export function sciExplanation(c: SciContact, anonymous: boolean) {
  if (isHistory(c)) return 'Past connections do not count towards your SCI™.';
  if (c.counts_in_sci) return 'Active connections with an SCI™ match of 30% or more count.';
  if (c.projection_state === 'UNAVAILABLE') {
    return anonymous ? 'Active connections with an SCI™ match of 30% or more count.' : null;
  }
  const score = displayScore(c.score);
  if (c.lifecycle_state !== 'CONNECTED') {
    return 'Not in your SCI™ yet. You need to connect and have an SCI™ match of at least 30%.';
  }
  if (score == null) return 'You’re connected. An SCI™ match score is not available yet.';
  if (score < 30) return 'Not counted in your SCI™. This match is below 30%.';
  return 'Connected, but not currently counted in your SCI™.';
}

export function personDetails(profile: ProfileBody | null, connected: boolean, ownIntent: string) {
  const fields: { label: string; value: string }[] = [];
  function add(label: string, text?: string | null) {
    if (text?.trim()) fields.push({ label, value: text.trim() });
  }
  if (connected && profile) {
    add('Company', profile.professional_details?.organization);
    add('City', profile.professional_details?.city);
    add('Industry', [...(profile.industries ?? [])]
      .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
      .map(i => i.custom_name || i.name).filter(Boolean).join(', '));
    add('Their intent', profile.intent?.text);
  }
  add('Your intent', ownIntent);
  return fields;
}

export function venueMapUrl(venue?: string | null, city?: string | null) {
  const place = venue?.trim();
  if (!place || /(?:[a-z]+:\/\/|www\.)/i.test(place) || /^(online\b|virtual\b|tbd\b|to be confirmed|zoom\b|google meet\b|microsoft teams\b)/i.test(place)) return null;
  const query = [place, city?.trim()].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
}

export function confirmedMeetingText(meeting?: RelationshipInteraction | null) {
  if (meeting?.outcome_type !== 'MEETING' || meeting.status !== 'VERIFIED') return null;
  const date = new Date(meeting.occurred_at);
  // The meeting is confirmed by both members. The rating is the viewer's own.
  return ['Last confirmed meeting', Number.isFinite(date.getTime()) && date.toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
  }), meeting.meeting_result_code && 'You chose “' + humanize(meeting.meeting_result_code) + '”'].filter(Boolean).join(' · ');
}
