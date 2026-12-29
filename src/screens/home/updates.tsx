import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { CompositeNavigationProp, useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CalendarClock, CalendarX, Check, Handshake, MailOpen, SlidersHorizontal, Ticket } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../../api/client';
import { coreApi } from '../../api/core';
import type { InAppNotification, Meeting, MemberUpdate, RelationshipInteraction } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { GoLiveMark } from '../../components/GoLiveMark';
import { Pressable } from '../../components/Pressable';
import { isRegistered, useEvents } from '../../context/EventsContext';
import { isInvited } from '../../events/invitations';
import { EventNotice, eventNotices } from '../../events/notices';
import { useNearby } from '../../context/NearbyContext';
import { onForegroundPush } from '../../push/push';
import { useAuth } from '../../context/AuthContext';
import { TipKey, usePrefs } from '../../context/PrefsContext';
import { HomeStackParamList, MainTabParamList } from '../../navigation/types';
import { dueByToday, dueLabel } from '../../reminders/due';
import { clearStepReminder, setStepReminder } from '../../reminders/stepReminder';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';

// The member's updates (Home shows the first few, the bell all of them).

type Nav = CompositeNavigationProp<NativeStackNavigationProp<HomeStackParamList>, BottomTabNavigationProp<MainTabParamList>>;

type Kind = 'network' | 'event' | 'tip';

export type Update = {
  key: string;
  kind: Kind;
  meta: string; // "Network · 3h": the label, then the time
  title: string;
  body: string;
  icon: React.ReactNode;
  onPress?: () => void;
  // The event an event update is about.
  eventId?: string;
  // Buttons under the text (e.g. "Not yet" / "Yes, we met").
  actions?: { label: string; track: string; primary?: boolean; onPress: () => void }[];
};

// Updates the member hasn't seen on the Updates screen yet (tips never count).
export function unseenUpdates(updates: Update[], seen: string[]): Update[] {
  return updates.filter((u) => u.kind !== 'tip' && !seen.includes(u.key));
}

// Each tip disappears once the member does the action (not on tap) and never returns.
const TIPS: { key: TipKey; title: string; body: string }[] = [
  {
    key: 'wentLive',
    title: 'Go Live when you arrive.',
    body: 'Check in if your event requires it. Tap Go Live and confirm to appear in event matches.',
  },
  { key: 'savedFilter', title: 'Set who you want to meet.', body: 'Use filters to choose which matches you see and which requests you receive.' },
  { key: 'confirmedMeeting', title: 'Confirm you met.', body: 'The morning after, two taps. Only meetings you both confirm count.' },
];

// Use the meeting date for both immediate prompts and morning follow-ups.
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function meetingDay(iso: string, now: number): string {
  const d = new Date(iso);
  const day = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
  const diff = day(now) - day(d.getTime());
  if (diff <= 0) return ' today';
  if (diff === 1) return ' yesterday';
  if (diff < 7) return ` on ${WEEKDAYS[d.getDay()]}`;
  return ` on ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function initialsOf(name: string | undefined) {
  const parts = (name ?? '').trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '')).toUpperCase() || '?';
}

// "2h", "3d", then a short date.
function ago(iso: string, now: number) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return `${Math.round(minutes / (24 * 60))}d`;
  const date = new Date(then);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

function eventDay(iso: string, now: number) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === new Date(now).toDateString()) return 'Today';
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

// The kind label's colour, as in the reference: confirm amber, network blue,
// events green, tips muted.
function kindColor(u: { kind: string }, label: string) {
  if (label === 'Confirm' || label === 'Next step') return '#B7791F';
  if (label === 'Event cancelled') return '#D92D20';
  if (u.kind === 'event') return '#00875A';
  if (u.kind === 'tip') return '#71767B';
  return '#1D9BF0';
}

// The server's Updates feed. null until it loads, and while the server has no
// feed yet (404): the list is then built on the phone as before.
export function useUpdatesFeed() {
  const [feed, setFeed] = useState<MemberUpdate[] | null>(null);
  const [notices, setNotices] = useState<EventNotice[]>([]);
  const [waitlistNotices, setWaitlistNotices] = useState<InAppNotification[]>([]);
  const [pendingMeetings, setPendingMeetings] = useState<RelationshipInteraction[]>([]);
  const load = useCallback(async () => {
    await Promise.all([
      coreApi.getUpdates().then(setFeed, (e) => {
        if (e instanceof ApiError && e.status === 404) setFeed(null);
      }),
      // Changed and cancelled events. A failure keeps what's already shown.
      coreApi.getNotifications().then((page) => {
        setNotices(eventNotices(page.items ?? []));
        setWaitlistNotices((page.items ?? []).filter(n => n.purpose_code === 'INTENT_MISSING' || n.purpose_code === 'INTENT_REVIEW' || n.purpose_code === 'SCI_WAITLIST_ENTERED' || n.purpose_code === 'SCI_WAITLIST_EXITED'));
      }, () => undefined),
      coreApi.getPendingMeetings().then(page => setPendingMeetings(page.items), () => undefined),
    ]);
  }, []);
  // Home and Updates suppress the foreground banner, so refresh the cards here.
  useFocusEffect(useCallback(() => onForegroundPush(({ data }) => {
    if (data.type === 'meeting_confirm') void load();
  }), [load]));
  return { feed, notices, waitlistNotices, pendingMeetings, load };
}

// The member's updates. Commits, new connections and events come from the
// server feed when there is one; "Did you meet…?", nearby and tips stay on
// the phone (their answers are kept there).
export function useUpdates(meetings: Meeting[], feed: MemberUpdate[] | null = null, notices: EventNotice[] = [], waitlistNotices: InAppNotification[] = [], pendingMeetings: RelationshipInteraction[] = []): Update[] {
  const navigation = useNavigation<Nav>();
  const { colors } = useTheme();
  const { memberId: ownerId } = useAuth();
  const { prefs, setContactNote } = usePrefs();
  const { events, refresh: refreshEvents } = useEvents();
  const { requests: nearbyRequests } = useNearby();
  const now = Date.now();
  const initialsStyle = { fontFamily: fonts.bodyBold, fontSize: 11, fontWeight: semibold, color: colors.text } as const;

  const recent = [...meetings].sort((a, b) => new Date(b.last_activity_at).getTime() - new Date(a.last_activity_at).getTime());

  // Commits made over Bluetooth with people nearby, newest first.
  const nearby = nearbyRequests
    .filter(r => (r.direction === 'in' && r.status !== 'declined') || (r.direction === 'out' && r.status === 'accepted'))
    .map(r => {
      const at = r.respondedAt ?? r.createdAt;
      const connected = r.status === 'accepted';
      const update: Update = {
        key: `nearby-${r.id}`,
        kind: 'network',
        meta: ['Nearby', ago(new Date(at).toISOString(), now)].filter(Boolean).join(' · '),
        title: connected ? r.peerName || r.peer.h : r.peer.h,
        body: connected ? 'You met nearby.' : 'Wants to meet you nearby.',
        icon: <Text style={initialsStyle}>{r.peer.i}</Text>,
        onPress: () => navigation.navigate('GoLiveTab', { screen: 'NearbyRequest', params: { requestId: r.id } }),
      };
      return { at, update };
    })
    .sort((a, b) => b.at - a.at)
    .map(x => x.update);

  // Each member answers independently for event Commits and Go Live connections.
  const ask = pendingMeetings.filter(m => m.can_respond && !!m.commit_id);
  const asking = new Set(ask.map(m => m.contact_member_id));
  const confirm = ask.map((m): Update => {
    const who = m.contact_name ?? 'your contact';
    const first = who.split(' ')[0] || who;
    return {
      key: `confirm-${m.commit_id}`,
      kind: 'network',
      meta: 'Confirm',
      title: `Did you meet ${first}${meetingDay(m.occurred_at, now)}?`,
      body: 'You can add a private note with either answer.',
      icon: <Avatar memberId={m.contact_member_id} initials={m.contact_name ? initialsOf(m.contact_name) : '?'} size="sm" />,
      actions: [
        { label: "No, we didn't", track: 'home_meeting_not_yet', onPress: () => navigation.navigate('MeetingOutcome', { memberId: m.contact_member_id, name: who, commitId: m.commit_id!, decision: 'DENY' }) },
        {
          label: 'Yes, we met',
          track: 'home_meeting_yes',
          primary: true,
          onPress: () => navigation.navigate('MeetingOutcome', { memberId: m.contact_member_id, name: who, commitId: m.commit_id!, decision: 'CONFIRM' }),
        },
      ],
    };
  });

  // Next steps due today or late (set on a person's page), oldest first:
  // only the member can do them, so they lead. Done ticks the step off;
  // Tomorrow moves it to 9:00 tomorrow.
  const steps = Object.entries(prefs.contactNotes)
    .filter(([, n]) => n.step && !n.stepDone && n.due && n.who && dueByToday(n.due))
    .sort(([, a], [, b]) => new Date(a.due!).getTime() - new Date(b.due!).getTime())
    .map(([linkId, n]): Update => {
      const { contact, role } = n.who!;
      const when = dueLabel(n.due!);
      return {
        key: `step-${linkId}-${n.due}`,
        kind: 'network',
        meta: `Next step · ${when === 'overdue' ? 'Overdue' : `Due ${when}`}`,
        title: n.step!,
        body: [contact.label, role].filter(Boolean).join(' · '),
        icon: <Avatar memberId={contact.contact_member_id ?? undefined} initials={initialsOf(contact.label)} size="sm" />,
        onPress: () => navigation.navigate('SciPerson', { contact, role, fromReminder: true }),
        actions: [
          {
            label: 'Tomorrow',
            track: 'home_step_tomorrow',
            onPress: () => {
              const due = new Date();
              due.setDate(due.getDate() + 1);
              due.setHours(9, 0, 0, 0);
              setContactNote(linkId, { due: due.toISOString() });
              void setStepReminder(ownerId, linkId, due.toISOString());
            },
          },
          {
            label: 'Done',
            track: 'home_step_done',
            primary: true,
            onPress: () => {
              setContactNote(linkId, { stepDone: true });
              void clearStepReminder(ownerId, linkId);
            },
          },
        ],
      };
    });

  const tipIcon = (key: TipKey) => {
    if (key === 'wentLive') return <GoLiveMark size={17} color={colors.accent} />;
    if (key === 'savedFilter') return <SlidersHorizontal size={15} color={colors.accent} />;
    return <Check size={15} color={colors.accent} strokeWidth={2.4} />;
  };
  const openTip = (key: TipKey) => {
    if (key === 'wentLive') navigation.navigate('GoLiveTab', { screen: 'GoLive' });
    if (key === 'savedFilter') navigation.navigate('GoLiveTab', { screen: 'Filters' });
  };

  const fromFeed = (feed ?? [])
    .filter(f => !(f.kind === 'CONNECTED' && f.member_id && asking.has(f.member_id)))
    .map((f): Update | null => {
      if (f.kind === 'COMMIT_RECEIVED') {
        return {
          key: f.update_id,
          kind: 'network',
          meta: ['Commit', ago(f.occurred_at, now)].filter(Boolean).join(' · '),
          title: f.title,
          body: f.detail ?? '',
          icon: <Handshake size={15} color={colors.accent} />,
          onPress: () => navigation.navigate('ChatTab', { screen: 'ChatHome', params: { tab: 'commits' }, initial: false }),
        };
      }
      if (f.kind === 'CONNECTED' && f.member_id) {
        const memberId = f.member_id;
        return {
          key: f.update_id,
          kind: 'network',
          meta: ['Connections', ago(f.occurred_at, now)].filter(Boolean).join(' · '),
          title: f.title,
          body: f.detail ?? '',
          icon: <Avatar memberId={memberId} initials={initialsOf(f.title)} size="sm" />,
          onPress: () => navigation.navigate('MemberProfile', { memberId, name: f.title, headline: f.detail }),
        };
      }
      if ((f.kind === 'EVENT_NOW' || f.kind === 'EVENT_UPCOMING') && f.event_id) {
        const eventId = f.event_id;
        return {
          key: f.update_id,
          kind: 'event',
          meta: ['Event', f.kind === 'EVENT_NOW' ? 'Happening now' : eventDay(f.occurred_at, now)].filter(Boolean).join(' · '),
          title: f.title,
          body: f.detail ?? '',
          icon: <Ticket size={15} color={colors.accent} />,
          eventId,
          onPress: () => navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId }, initial: false }),
        };
      }
      return null;
    })
    .filter((u): u is Update => u !== null);

  const waitlistChanges = waitlistNotices.map((n): Update => n.purpose_code.startsWith('INTENT_') ? ({
    key: n.notification_id,
    kind: 'network',
    meta: ago(n.created_at, now),
    title: n.purpose_code === 'INTENT_REVIEW' ? 'Review your networking intent' : 'Complete your networking intent',
    body: 'Tell Ol-ga what you offer and who you want to meet.',
    icon: <SlidersHorizontal size={15} color={colors.accent} />,
    onPress: () => navigation.navigate('Business', { setup: true }),
  }) : ({
    key: `waitlist-${n.notification_id}`,
    kind: 'network',
    meta: ['SCI™ · Waitlist', ago(n.created_at, now)].filter(Boolean).join(' · '),
    title: `${n.contact_label || 'A contact'} ${n.purpose_code === 'SCI_WAITLIST_ENTERED' ? 'moved into' : 'moved out of'} your Waitlist`,
    body: 'Their fit score has changed.',
    icon: <SlidersHorizontal size={15} color={colors.accent} />,
    onPress: () => navigation.navigate('NetworkTab', { screen: 'SciPeople', params: n.purpose_code === 'SCI_WAITLIST_ENTERED' ? { band: 'WAITLIST' } : {} }),
  }));

  // First in the list: the member may otherwise turn up to the wrong place.
  const eventChanges = notices.map((n): Update => {
    const cancelled = n.kind === 'cancelled';
    return {
      key: `notice-${n.id}`,
      kind: 'event',
      meta: cancelled ? 'Event cancelled' : 'Event updated',
      title: n.name ?? 'An event you registered for',
      body: cancelled ? n.reason ?? 'This event has been cancelled.' : 'Check the latest date and venue.',
      icon: cancelled ? <CalendarX size={15} color={colors.accent} /> : <CalendarClock size={15} color={colors.accent} />,
      onPress: () => {
        refreshEvents();
        navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: n.eventId }, initial: false });
      },
    };
  });

  // Waiting for an answer, so they come before everything else about events.
  const invited = (events ?? []).filter(e => isInvited(e, now));
  const invitedIds = new Set(invited.map(e => e.event_id));
  const invitations = invited.map((e): Update => ({
    key: `invitation-${e.event_id}`,
    kind: 'event',
    meta: 'Invitation',
    title: e.name,
    body: ['You’re invited', eventDay(e.starts_at, now), e.venue].filter(Boolean).join(' · '),
    icon: <MailOpen size={15} color={colors.accent} />,
    onPress: () => navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: e.event_id }, initial: false }),
  }));

  if (feed) {
    const invitationKeys = new Set((feed ?? []).filter(f => f.event_id && invitedIds.has(f.event_id)).map(f => f.update_id));
    return [...steps, ...invitations, ...eventChanges, ...waitlistChanges, ...confirm, ...nearby, ...fromFeed.filter(u => !invitationKeys.has(u.key)), ...tips()];
  }

  return [
    ...steps,
    ...invitations,
    ...eventChanges,
    ...waitlistChanges,
    ...confirm,
    ...nearby,
    ...recent
      .filter(m => !asking.has(m.member_id))
      .map((m): Update => ({
        key: `network-${m.conversation_id}`,
        kind: 'network',
        meta: ['Connections', ago(m.last_activity_at, now)].filter(Boolean).join(' · '),
        title: m.display_name ?? 'A new contact',
        body: m.headline || 'In your network',
        icon: <Avatar memberId={m.member_id} initials={m.display_name ? initialsOf(m.display_name) : '?'} size="sm" />,
        onPress: () => navigation.navigate('MemberProfile', { memberId: m.member_id, name: m.display_name, headline: m.headline }),
      })),
    ...(events ?? [])
      .filter(e => new Date(e.ends_at).getTime() > now && !invitedIds.has(e.event_id))
      .map((e): Update => {
        const started = new Date(e.starts_at).getTime() <= now;
        const going = typeof e.attendee_count === 'number' && e.attendee_count > 0 ? `${e.attendee_count.toLocaleString('en-US')} going` : '';
        return {
          key: `event-${e.event_id}`,
          kind: 'event',
          meta: ['Event', started ? 'Happening now' : eventDay(e.starts_at, now)].filter(Boolean).join(' · '),
          title: e.name,
          body: [e.venue, isRegistered(e) ? 'Registered' : 'Open for registration', going].filter(Boolean).join(' · '),
          icon: <Ticket size={15} color={colors.accent} />,
          eventId: e.event_id,
          onPress: () => navigation.navigate('EventsTab', { screen: 'EventDetail', params: { eventId: e.event_id }, initial: false }),
        };
      }),
    ...tips(),
  ];

  function tips() {
    return TIPS.filter(t => !prefs.tipsDone[t.key]).map(
      (t): Update => ({
        key: `tip-${t.key}`,
        kind: 'tip',
        meta: 'Tip',
        title: t.title,
        body: t.body,
        icon: tipIcon(t.key),
        onPress: t.key === 'confirmedMeeting' ? undefined : () => openTip(t.key),
      }),
    );
  }
}

// One update as a flat X-style row: a small icon, the kind and time on one
// line, the title, then one muted line of detail.
export function UpdateRow({ update: u, first }: { update: Update; first?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [label, when] = u.meta.split(' · ');
  const tag = (u.kind === 'event' ? when || label : label).toUpperCase();
  const time = u.kind === 'event' ? '' : when;
  return (
    <Pressable track="home_update"
      onPress={u.onPress}
      disabled={!u.onPress}
      android_ripple={u.onPress ? { color: colors.accentFill } : undefined}
      style={[styles.row, !first && styles.divider]}
      accessibilityRole={u.onPress ? 'button' : undefined}
    >
      <View style={styles.icon}>{u.icon}</View>
      <View style={styles.body}>
        <View style={styles.metaRow}>
          <Text style={[styles.kind, { color: kindColor(u, label) }]}>{tag}</Text>
          {!!time && <Text style={styles.when}>{time}</Text>}
        </View>
        <Text style={styles.title}>{u.title}</Text>
        {!!u.body && <Text style={styles.detail}>{u.body}</Text>}
        {!!u.actions?.length && (
          <View style={styles.actions}>
            {u.actions.map(a => (
              <Pressable
                track={a.track}
                key={a.label}
                onPress={a.onPress}
                accessibilityRole="button"
                style={({ pressed }) => [styles.action, a.primary && styles.actionPrimary, pressed && styles.pressed]}
              >
                <Text style={[styles.actionText, a.primary && styles.actionTextPrimary]}>{a.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    icon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentFill, overflow: 'hidden' },
    body: { flex: 1 },
    metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    kind: { fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 0.6, fontWeight: semibold },
    when: { fontSize: 11.5, color: colors.muted },
    title: { fontFamily: fonts.bodyBold, fontWeight: semibold, fontSize: 13.5, lineHeight: 18, color: colors.text, marginTop: 1 },
    detail: { fontSize: 12.5, lineHeight: 17, color: colors.muted },
    actions: { flexDirection: 'row', gap: 8, marginTop: 7 },
    action: { height: 28, paddingHorizontal: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' },
    actionPrimary: { backgroundColor: colors.ink, borderColor: colors.ink },
    actionText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.text },
    actionTextPrimary: { color: colors.onInk },
    pressed: { opacity: 0.7 },
  });
