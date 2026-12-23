import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo, useState } from 'react';
import { coreApi } from '../../api/core';
import type { ProfileBody, SciContact } from '../../api/types';
import { MemberProfileParams } from '../../navigation/types';
import { roleLabel } from '../../utils/commitText';
import { PersonPage } from '../sci/SciPersonScreen';

// Registered in both the Home and Chat stacks, so Back returns to where the
// member was.
type Props = NativeStackScreenProps<{ MemberProfile: MemberProfileParams }, 'MemberProfile'>;

// Another member's profile. Ol-ga decides what may be seen (the name only for
// a connection; never email or phone).
export function MemberProfileScreen({ route, navigation }: Props) {
  const { memberId, name, headline, score, reason, context, commit } = route.params;
  const [loaded, setProfile] = useState<{ id: string; body: ProfileBody } | null>(null);
  const profile = loaded?.id === memberId ? loaded.body : null;
  const [linked, setLinked] = useState<SciContact | null>(null);
  useFocusEffect(useCallback(() => {
    let live = true;
    setLinked(null);
    coreApi.getSciContacts({ contact_member_id: memberId, limit: 1 }).then(page => {
      // Older APIs may ignore the filter. Never show a different member.
      const hit = page.items?.find(c => c.contact_member_id === memberId && c.lifecycle_state === 'CONNECTED'
        && c.projection_state === 'ACTIVE');
      if (live) setLinked(hit ?? null);
    }).catch(() => {});
    return () => { live = false; };
  }, [memberId]));
  const current = linked?.contact_member_id === memberId ? linked : null;

  useFocusEffect(useCallback(() => {
    let live = true;
    setProfile(null);
    coreApi
      .getMember(memberId)
      .then((p) => live && setProfile({ id: memberId, body: p }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [memberId]));

  // The same person page as the Network list, for anyone you've met.
  const contact = useMemo<SciContact>(
    () => current ?? ({
      link_id: `member:${memberId}`,
      contact_member_id: memberId,
      // Names stay hidden until a Commit is accepted: the role stands in.
      label: profile?.display_name || name || headline || profile?.headline || 'Ol-ga member',
      lifecycle_state: 'UNKNOWN',
      score: null,
      band: 'REPOSITORY',
      is_estimated: false,
      counts_in_sci: false,
      counts_in_potential: false,
      projection_state: 'UNAVAILABLE',
      outcome_points: 0,
      tie_strength: 0,
      projection_version: 0,
      as_of: '',
    }),
    [memberId, name, headline, profile?.display_name, profile?.headline, current]
  );
  const named = Boolean(current || profile?.display_name || name);
  const role = (named ? profile?.headline || headline : undefined) || roleLabel(profile?.role_category) || undefined;
  // Shown once you're connected. Company and Looking for get their values when
  // Core returns them on GET /v1/members/{id}.
  const details =
    named && profile
      ? [
          { label: 'Company' },
          {
            label: 'Industry',
            value: [...(profile.industries ?? [])]
              .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
              .map((i) => i.custom_name || i.name)
              .join(', '),
          },
          { label: 'Looking for' },
        ]
      : undefined;

  return (
    <PersonPage
      key={contact.link_id}
      contact={contact}
      role={role}
      details={details}
      about={profile?.professional_summary}
      discoveryScore={score}
      why={reason}
      howMet={context}
      anonymous={!named}
      onCommit={commit ? () => (navigation as unknown as { navigate: (r: 'Commit', p: { memberId: string }) => void }).navigate('Commit', { memberId }) : undefined}
      navigation={navigation}
    />
  );
}
