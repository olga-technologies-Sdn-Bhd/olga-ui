import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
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
  const [profile, setProfile] = useState<ProfileBody | null>(null);

  useEffect(() => {
    let live = true;
    coreApi
      .getMember(memberId)
      .then((p) => live && setProfile(p))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [memberId]);

  // The same person page as the Network list, for anyone you've met.
  const contact = useMemo<SciContact>(
    () => ({
      link_id: `member:${memberId}`,
      contact_member_id: memberId,
      // Names stay hidden until a Commit is accepted: the role stands in.
      label: profile?.display_name || name || headline || profile?.headline || 'Ol-ga member',
      lifecycle_state: 'JOINED',
      score: typeof score === 'number' ? Math.round(score * 100) : null,
      band: 'NETWORK',
      is_estimated: false,
      counts_in_sci: false,
      counts_in_potential: false,
      projection_state: '',
      outcome_points: 0,
      tie_strength: 0,
      projection_version: 0,
      as_of: '',
    }),
    [memberId, name, headline, profile?.display_name, profile?.headline, score]
  );
  const named = Boolean(profile?.display_name || name);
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
      contact={contact}
      role={role}
      details={details}
      about={profile?.professional_summary}
      why={reason}
      howMet={context}
      anonymous={!named}
      onCommit={commit ? () => (navigation as unknown as { navigate: (r: 'Commit', p: { memberId: string }) => void }).navigate('Commit', { memberId }) : undefined}
      navigation={navigation}
    />
  );
}
