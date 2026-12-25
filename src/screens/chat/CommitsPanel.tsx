import { nearbyInbox } from '../../nearby/types';
import { useNearby } from '../../context/NearbyContext';
import { navigationRef } from '../../navigation/navigationRef';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ban, Check, X } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { usePollWhileFocused } from '../../utils/usePollWhileFocused';
import { newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import type { IncomingCommit, Meeting, OutgoingCommit } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { ListGroup, ListRow } from '../../components/ListGroup';
import { Pill } from '../../components/Pill';
import { ReportMemberLink, ReportMemberSheet } from '../../components/ReportMemberSheet';
import { showDialog } from '../../components/DialogHost';
import { Screen } from '../../components/Screen';
import { Silhouette } from '../../components/Silhouette';
import { useInvitations } from '../../context/InvitationsContext';
import { ChatStackParamList } from '../../navigation/types';
import { PendingInvitations } from '../sci/PendingInvitations';
import { ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { commitErrorMessage, planLine, roleLabel, WHEN_LABELS, whereLabel } from '../../utils/commitText';
import { getInitials } from '../../utils/initials';
import { haptics } from '../../utils/haptics';

// Report and Block on an incoming Commit (SAF-01, by request ID): built and
// working on dev, hidden for now at the client's request. true shows them.
const SHOW_COMMIT_SAFETY = false;

// Poll while focused to recover missed pushes.
const REFRESH_MS = 15000;

const STATUS_LABELS: Record<OutgoingCommit['status'], string> = {
  PENDING: 'Request sent',
  ACCEPTED: 'Accepted',
  EXPIRED: 'Expired',
};

function formatTime(iso: string) {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// What a sent request was about: an invitation link the person accepted, a
// general request (no event), or a Commit with its plan.
function sentContext(o: OutgoingCommit): string {
  if (o.context_id === 'SCI_INVITATION') return 'Accepted your invitation';
  if (!o.plan) return 'General request';
  return planLine(o.plan);
}

// Chat > Commits: "Incoming requests" above, answered with Accept or Decline;
// meetings below, only after Accept.
export function CommitsPanel() {
  const navigation = useNavigation<NativeStackNavigationProp<ChatStackParamList>>();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { pending: invitations, refresh: refreshInvitations, loading: invitesLoading,
    error: inviteError, retry: retryInvites, loadMore, hasMore } = useInvitations();
  const [serverInbox, setIncoming] = useState<IncomingCommit[] | null>(null);
  const { requests } = useNearby();
  const { nearby, showServer } = nearbyInbox(requests);
  const incoming = serverInbox?.filter(showServer) ?? null;
  const [outgoing, setOutgoing] = useState<OutgoingCommit[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  // SAF-01: the incoming Commit whose (anonymous) sender is being reported.
  const [reporting, setReporting] = useState<IncomingCommit | null>(null);
  // One key per answer, reused if that same answer is retried.
  const answerKeys = useRef<Record<string, string>>({});

  const [sentError, setSentError] = useState<string | null>(null);
  const refreshId = useRef(0);
  const load = useCallback(async () => {
    const id = ++refreshId.current;
    let receivedPage = false;
    let sentPage = false;
    refreshInvitations();
    // Render each section as it arrives. Ignore older polls after a manual refresh.
    await Promise.all([
      coreApi.getIncomingCommits((items) => {
        if (id !== refreshId.current) return;
        receivedPage = true;
        setIncoming(items);
        setLoadError(null);
      }).then((items) => {
        if (id !== refreshId.current) return;
        setIncoming(items);
        setLoadError(null);
      }).catch((e) => {
        if (id === refreshId.current) setLoadError(receivedPage ? "Some older requests couldn’t load. Retrying automatically." : commitErrorMessage(e, "Couldn't load your requests"));
      }),
      coreApi.getOutgoingCommits((items) => {
        if (id !== refreshId.current) return;
        sentPage = true;
        setOutgoing(items);
        setSentError(null);
      }).then((items) => {
        if (id !== refreshId.current) return;
        setOutgoing(items);
        setSentError(null);
      }).catch((e) => {
        if (id === refreshId.current) setSentError(sentPage ? "Some older requests couldn’t load. Retrying automatically." : commitErrorMessage(e, "Couldn't load sent requests"));
      }),
      coreApi.getMeetings().then((meet) => {
        if (id === refreshId.current) setMeetings(meet.items.filter((m) => m.plan));
      }).catch(() => null),
    ]);
  }, [refreshInvitations]);

  usePollWhileFocused(load, REFRESH_MS);

  function keyFor(requestId: string, decision: string) {
    const k = `${requestId}:${decision}`;
    answerKeys.current[k] ??= newIdempotencyKey();
    return answerKeys.current[k];
  }

  async function accept(commit: IncomingCommit) {
    setBusy(commit.request_id);
    setRowErrors(({ [commit.request_id]: _, ...rest }) => rest);
    try {
      const result = await coreApi.acceptCommit(commit.request_id, { idempotencyKey: keyFor(commit.request_id, 'ACCEPT') });
      haptics.success();
      refreshId.current++;
      setIncoming((list) => (list ?? []).filter((c) => c.request_id !== commit.request_id));
      if (commit.plan) {
        navigation.navigate('Meetup', {
          memberId: result.member_id,
          name: result.display_name,
          headline: commit.sender.headline,
          where: commit.plan.where,
          when: commit.plan.when,
          eventName: commit.event?.name,
          picker: 'you', // "Their choice" means the receiver picks
          score: commit.sender.score,
          conversationId: result.conversation_id,
          justAccepted: true,
        });
      } else {
        // A general request has no meeting plan: straight to the new chat.
        navigation.navigate('Conversation', { conversationId: result.conversation_id, memberId: result.member_id });
      }
      load();
    } catch (e) {
      setRowErrors((r) => ({ ...r, [commit.request_id]: commitErrorMessage(e, "Couldn't accept") }));
      load();
    } finally {
      setBusy(null);
    }
  }

  async function decline(commit: IncomingCommit) {
    setBusy(commit.request_id);
    setRowErrors(({ [commit.request_id]: _, ...rest }) => rest);
    try {
      await coreApi.declineCommit(commit.request_id, { idempotencyKey: keyFor(commit.request_id, 'DECLINE') });
      refreshId.current++;
      setIncoming((list) => (list ?? []).filter((c) => c.request_id !== commit.request_id));
      setNotice("Declined. They won't be told.");
      void load();
    } catch (e) {
      setRowErrors((r) => ({ ...r, [commit.request_id]: commitErrorMessage(e, "Couldn't decline") }));
      load();
    } finally {
      setBusy(null);
    }
  }

  // Block the sender without ever learning who they are (by request ID).
  function confirmBlock(commit: IncomingCommit) {
    showDialog(
      'Block this person?',
      "They won't be able to send you requests or message you, and they won't be told.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: () => block(commit) },
      ],
      { icon: Ban }
    );
  }

  async function block(commit: IncomingCommit) {
    setBusy(commit.request_id);
    setRowErrors(({ [commit.request_id]: _, ...rest }) => rest);
    try {
      await coreApi.blockCommitSender(commit.request_id);
      refreshId.current++;
      setIncoming((list) => (list ?? []).filter((c) => c.request_id !== commit.request_id));
      void load();
      setNotice("Blocked. They won't be told.");
    } catch (e) {
      setRowErrors((r) => ({ ...r, [commit.request_id]: commitErrorMessage(e, "Couldn't block") }));
      load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen glow={false} onRefresh={load} contentStyle={styles.panel}>

      {invitations.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Invitations · {invitations.length}{hasMore ? '+' : ''}</Text>
          <PendingInvitations />
        </>
      )}

      {inviteError && <Text style={styles.error} accessibilityRole="alert">{inviteError}</Text>}
      {(hasMore || inviteError) && (
        <Pressable track="invitations_page" accessibilityRole="button" disabled={invitesLoading}
          onPress={() => void (inviteError ? retryInvites() : loadMore())} style={styles.chip}>
          <Text style={styles.sub}>{invitesLoading ? 'Loading invitations…' : inviteError ? 'Retry invitations' : 'Load more invitations'}</Text>
        </Pressable>
      )}

      {incoming === null && !loadError && <OlgaSpinner color={colors.brand} />}
      {loadError && <Text style={styles.error}>{loadError}</Text>}
      {notice && <Text style={styles.sub}>{notice}</Text>}
      {nearby.length > 0 && <View>
        <Text style={styles.sectionTitle}>Nearby requests · {nearby.length}</Text>
        {nearby.map(r => <Pressable track="nearby_request_open" key={r.id} style={styles.request} accessibilityRole="button"
          onPress={() => navigationRef.navigate('GoLiveTab', { screen: 'NearbyRequest', params: { requestId: r.id } })}>
          <Text style={styles.sectionTitle}>{r.peer.h || 'Nearby member'}</Text>
          <Text style={styles.sub}>Review request</Text>
        </Pressable>)}
      </View>}
      {!inviteError && !invitesLoading && !invitations.length && !loadError && !nearby.length && incoming?.length === 0 && <Text style={styles.sub}>No Commits right now. Commits from people at your events appear here.</Text>}

      {!!incoming?.length && (
        <View>
          <Text style={styles.sectionTitle}>Commit requests · {incoming.length}</Text>
          {incoming.map((c) => (
            <View key={c.request_id} style={styles.request}>
              <View style={styles.row}>
                <Silhouette size="sm" />
                <View style={styles.flex}>
                  <Text style={styles.h3}>{c.sender.headline || 'Attendee'}</Text>
                  {typeof c.sender.score === 'number' && <Text style={styles.relevant}>{Math.round(c.sender.score * 100)}% relevant</Text>}
                  <Text style={styles.meta}>
                    {c.plan ? `${WHEN_LABELS[c.plan.when] ?? c.plan.when} · ${whereLabel(c.plan.where)}` : c.context_id === 'SCI_INVITATION' ? 'Accepted your invitation' : 'Connection request'}
                  </Text>
                </View>
                <Pressable
                  track="decline"
                  onPress={() => decline(c)}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  accessibilityLabel="Decline, they won't be told"
                  style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
                >
                  <X size={17} color={colors.text} strokeWidth={2.4} />
                </Pressable>
                <Pressable
                  track="accept"
                  onPress={() => accept(c)}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  accessibilityLabel="Accept"
                  style={({ pressed }) => [styles.chip, styles.chipOn, pressed && styles.pressed]}
                >
                  {busy === c.request_id ? <OlgaSpinner color={colors.onInk} /> : <Check size={17} color={colors.onInk} strokeWidth={2.6} />}
                </Pressable>
              </View>
              {!c.plan && !!c.note?.trim() && <Text style={styles.note}>“{c.note.trim()}”</Text>}
              {SHOW_COMMIT_SAFETY && (
                <View style={styles.safety}>
                  <ReportMemberLink track="report" onPress={() => setReporting(c)} />
                  <ReportMemberLink track="block" label="Block" icon={Ban} onPress={() => confirmBlock(c)} />
                </View>
              )}
              {rowErrors[c.request_id] && <Text style={styles.error}>{rowErrors[c.request_id]}</Text>}
            </View>
          ))}
          <Text style={styles.footnote}>Names appear after you both accept. They won’t know if you decline.</Text>
        </View>
      )}

      {meetings.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Meetings</Text>
          <ListGroup>
            {meetings.map((m) => (
              <ListRow track="meeting_open"
                key={m.conversation_id}
                leading={<Avatar initials={m.display_name ? getInitials(m.display_name) : '?'} memberId={m.member_id} />}
                title={m.display_name ?? 'Your meeting'}
                subtitle={m.headline}
                threeLines
                detail={
                  m.plan && (
                    <View style={styles.planRow}>
                      <Check size={13} color={colors.positive} strokeWidth={2.6} />
                      <Text style={styles.planText}>{planLine(m.plan)}</Text>
                    </View>
                  )
                }
                trailing={<Text style={styles.time}>{formatTime(m.last_activity_at)}</Text>}
                onPress={
                  m.plan
                    ? () => navigation.navigate('Meetup', { memberId: m.member_id, name: m.display_name, headline: m.headline, where: m.plan!.where, when: m.plan!.when })
                    : undefined
                }
              />
            ))}
          </ListGroup>
        </>
      )}

      {sentError && <Text style={styles.error}>{sentError}</Text>}
      {outgoing.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Sent</Text>
          <ListGroup>
            {outgoing.map((o) => {
              const accepted = o.status === 'ACCEPTED';
              const named = accepted && !!o.recipient.display_name;
              return (
                <ListRow track="sent_commit_open"
                  key={o.request_id}
                  leading={named ? <Avatar initials={getInitials(o.recipient.display_name!)} /> : <Silhouette />}
                  // The name appears only once they accept.
                  title={named ? o.recipient.display_name! : o.recipient.headline || 'Attendee'}
                  subtitle={named ? o.recipient.headline : o.recipient.role_category ? roleLabel(o.recipient.role_category) : null}
                  threeLines
                  detail={<Text style={styles.planMuted}>{sentContext(o)}</Text>}
                  trailing={<Pill label={STATUS_LABELS[o.status]} tone={accepted ? 'positive' : 'default'} />}
                  onPress={
                    accepted && o.plan && o.context_id !== 'SCI_INVITATION'
                      ? () =>
                          navigation.navigate('Meetup', {
                            name: o.recipient.display_name,
                            headline: o.recipient.headline,
                            where: o.plan!.where,
                            when: o.plan!.when,
                            eventName: o.event?.name,
                            picker: 'them',
                          })
                      : accepted && o.conversation_id
                      ? () => navigation.navigate('Conversation', { conversationId: o.conversation_id })
                      : undefined
                  }
                />
              );
            })}
          </ListGroup>
        </>
      )}
      <ReportMemberSheet
        visible={reporting !== null}
        onClose={() => setReporting(null)}
        target={{ commitRequestId: reporting?.request_id ?? '' }}
        who={reporting?.sender.headline}
      />
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // Report and Block, quiet, under Accept and Decline.
    safety: { flexDirection: 'row', justifyContent: 'flex-end', gap: 18 },
    flex: { flex: 1 },
    panel: { paddingTop: 6, gap: 14 },
    h3: { fontFamily: fonts.bodyBold, fontSize: 14, lineHeight: 18, fontWeight: semibold, color: colors.text },
    sub: { fontSize: 13, lineHeight: 18, color: colors.muted },
    note: { fontSize: 13, lineHeight: 18, color: colors.text, marginTop: 4, marginLeft: 46 },
    small: { fontSize: 11, lineHeight: 16, color: colors.muted, marginTop: 8 },
    sectionTitle: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.muted, fontWeight: semibold, marginBottom: 2 },
    error: { fontSize: 12, color: colors.danger, marginTop: 6 },
    meta: { fontSize: 12, lineHeight: 16, color: colors.muted },
    request: { paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    relevant: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
    chip: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.outline, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    pressed: { opacity: 0.6 },
    footnote: { fontSize: 12, color: colors.muted, marginTop: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
    actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
    planRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    planMuted: { fontSize: 12, color: colors.muted },
    time: { fontSize: 12, color: colors.muted },
    planText: { fontFamily: fonts.bodyBold, fontSize: 12, fontWeight: semibold, color: colors.positive },
  });
