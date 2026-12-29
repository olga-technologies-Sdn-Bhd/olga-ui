import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BellOff, EllipsisVertical, Lock, ShieldAlert } from 'lucide-react-native';
import { FlatList, Platform, ScrollView, StyleSheet, Text, TextInput, View, type FlatListProps } from 'react-native';
import { Pressable } from '../../components/Pressable';
import { OlgaSpinner } from '../../components/OlgaSpinner';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, getMemberId, INVALID_RESPONSE, newIdempotencyKey, REQUEST_CANCELLED } from '../../api/client';
import { isOffline } from '../../api/offlineCache';
import { coreApi } from '../../api/core';
import type { ChatMessage, Conversation, MessageHistoryPage, ReportCategory } from '../../api/types';
import { Avatar } from '../../components/Avatar';
import { BackHeader } from '../../components/BackHeader';
import { BottomSheet, SheetChoices, SheetGroup, SheetOption } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { ChatBubble } from '../../components/ChatBubble';
import { ChatComposer } from '../../components/ChatComposer';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Pill } from '../../components/Pill';
import { ReportMemberSheet } from '../../components/ReportMemberSheet';
import { Screen } from '../../components/Screen';
import { CHAT_MESSAGE_POLL_MS } from '../../config/env';
import { useAuth } from '../../context/AuthContext';
import { useEvents } from '../../context/EventsContext';
import { ChatStackParamList } from '../../navigation/types';
import { radius, ThemeColors } from '../../theme/colors';
import { useTheme } from '../../theme/ThemeContext';
import { fonts, semibold } from '../../theme/typography';
import { dayKey, formatClock, formatDayLabel } from '../../utils/chatTime';
import { getInitials } from '../../utils/initials';
import { usePollWhileFocused } from '../../utils/usePollWhileFocused';
import { useNearby } from '../../context/NearbyContext';
import { useChatEvents } from '../../context/ChatRealtimeContext';
import { MAX_NEARBY_BODY, NearbyReach, useOfflineChat } from '../../context/OfflineChatContext';
import { isOffensive } from '../../chat/moderation';
import { loadPendingText, patchPendingText, queuePendingAttachment, queuePendingText, removePendingText, type PendingText } from '../../chat/textOutbox';
import { openStagedAttachment, StagedAttachmentUnavailable } from '../../chat/attachmentOutbox';
import { attachmentError, checkFile, pickPdf, pickPhoto, rememberSent, retryDownloads, uploadAttachment, type LocalFile, type PickResult } from '../../chat/attachments';
import { askMicrophone, cancelRecording, startRecording, stopPlayback, stopRecording } from '../../chat/voice';
import { ChatAttachment } from '../../components/ChatAttachment';
import { FALLBACK_NAME } from './ChatsPanel';

type Props = NativeStackScreenProps<ChatStackParamList, 'Conversation'>;

const PAGE_SIZE = 100; // server max
const HISTORY_PAGE_SIZE = 40;
const MAX_BODY = 4000;
const MAX_REPORT_NOTE = 2000;
const HOUR_MS = 60 * 60 * 1000;
// "I'm typing" goes to Core at most this often, and only for real text.
const TYPING_EVERY_MS = 3000;
// How long their "typing…" shows when expires_at can't be trusted (clock skew).
const TYPING_FALLBACK_MS = 6000;
const NOTE_FOR_MS = 4000;

// The prototype's quick replies (pill label -> message text).
const QUICK_REPLIES = [
  { label: 'Coffee bar, 10 min', text: 'Coffee bar in 10 minutes?' },
  { label: 'Here, now', text: 'I’m here now.' },
  { label: 'After keynote', text: 'Can we meet after the keynote?' },
];

const MUTE_OPTIONS = [
  { label: '8 hours', ms: 8 * HOUR_MS },
  { label: '1 week', ms: 7 * 24 * HOUR_MS },
  // No "forever" on the server: a date far in the future.
  { label: 'Until I turn it back on', ms: 100 * 365 * 24 * HOUR_MS },
];

const REPORT_CATEGORIES: { value: ReportCategory; label: string }[] = [
  { value: 'SPAM', label: 'Spam' },
  { value: 'HARASSMENT', label: 'Harassment' },
  { value: 'INAPPROPRIATE', label: 'Inappropriate' },
  { value: 'SCAM', label: 'Scam' },
  { value: 'OTHER', label: 'Other' },
];

// Sent by me, not yet confirmed by the server. The same message_id, body and
// Idempotency-Key are reused on every retry so the server never stores it twice.
type Outgoing = PendingText & {
  // From the last error, for support; never shown.
  correlationId?: string;
};
const sending = new Set<string>();

type ThreadRow =
  | { kind: 'msg'; key: string; at: string; node: () => React.ReactNode }
  | { kind: 'day'; key: string; label: string };

// A 500 is retried a few times with the same key, then left to the user.
const MAX_SERVER_ERROR_ATTEMPTS = 3;

type Sheet =
  | { kind: 'mine'; message: ChatMessage }
  // The key is made once per delete and reused if that delete is retried.
  | { kind: 'confirmDelete'; message: ChatMessage; idempotencyKey: string }
  | { kind: 'theirs'; message: ChatMessage }
  | { kind: 'report'; message: ChatMessage }
  | { kind: 'reported' }
  | { kind: 'confirmBlock' }
  | { kind: 'mute' }
  // The composer's paperclip: camera, photos, PDF.
  | { kind: 'attach' }
  // The header's ⋮: mute, report the member, block.
  | { kind: 'menu' };

const bySequence = (a: ChatMessage, b: ChatMessage) => a.server_sequence - b.server_sequence;

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((m) => [m.message_id, m]));
  incoming.forEach((m) => byId.set(m.message_id, m));
  return [...byId.values()].sort(bySequence);
}

function cantSendNote(conversation: Conversation) {
  if (conversation.status === 'CLOSED') return 'This conversation has ended.';
  if (conversation.status === 'RESTRICTED') return "You can't send messages in this conversation.";
  return "Messaging isn't available in this conversation right now.";
}

function errorCode(e: unknown) {
  return e instanceof ApiError ? e.code : 'unknown';
}

// Bluetooth status under the composer when Ol-ga can't be reached.
function nearbyNote(reach: NearbyReach, firstName: string) {
  switch (reach) {
    case 'ready':
      return `You’re offline. Messages to ${firstName} are encrypted and sent over Bluetooth.`;
    case 'nearby-off':
      return 'You’re offline. Turn on Nearby in Go Live to send messages over Bluetooth.';
    case 'key-changed':
      return `${firstName} is using a new phone. To send over Bluetooth, select Trust new phone.`;
    default:
      return `You’re offline. Messages will send when ${firstName} is nearby or you’re back online.`;
  }
}

// Just the time; only a message still on this phone says so.
function localStatus(m: { from: 'me' | 'them'; delivered: boolean; synced: boolean; sentAt: string }) {
  return m.from === 'me' && !m.delivered && !m.synced ? 'Waiting to send' : formatClock(m.sentAt);
}

export function ConversationScreen(props: Props) {
  const { conversationId, memberId } = props.route.params;
  return <ConversationThread key={conversationId ?? memberId} {...props} />;
}

function ConversationThread({ route, navigation }: Props) {
  const chat = useOfflineChat();
  const { online } = useNearby();
  const givenPeer = route.params.memberId ? chat.peerFor(route.params.memberId) : undefined;
  const conversationPeer = route.params.conversationId ? chat.peerForConversation(route.params.conversationId) : undefined;
  // Bluetooth-only connections have no Ol-ga conversation yet ('' until they do).
  const conversationId = route.params.conversationId ?? givenPeer?.conversationId ?? '';
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { memberId: myId } = useAuth();
  // "Connected at {event}": the Commit's event, from the meetings list.
  const { events } = useEvents();
  const [metAt, setMetAt] = useState<string | null>(null);
  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    coreApi
      .getMeetings()
      .then((page) => {
        const eventId = page?.items?.find((m) => m.conversation_id === conversationId)?.plan?.event_id;
        const name = eventId ? (events ?? []).find((e) => e.event_id === eventId)?.name : undefined;
        if (live && name) setMetAt(name);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [conversationId, events]);
  const isFocused = useIsFocused();

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const [outboxError, setOutboxError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [reportCategory, setReportCategory] = useState<ReportCategory | null>(null);
  const [reportNote, setReportNote] = useState('');
  // Reporting the member (SAF-01), not one message.
  const [reportingMember, setReportingMember] = useState(false);
  // Ol-ga couldn't be reached on the last try: send over Bluetooth instead.
  const [networkDown, setNetworkDown] = useState(false);
  // They're typing (TypingStarted.v1), until the timer runs out.
  const [theyType, setTheyType] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  // A voice note being recorded: milliseconds so far, null when not.
  const [recordingMs, setRecordingMs] = useState<number | null>(null);
  const recordingRef = useRef(false);
  const wantsRecording = useRef(false);
  // A short note above the composer (a file that can't be sent, mic denied).
  const [composerNote, setComposerNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Uploads in flight, to cancel them.
  const aborts = useRef(new Map<string, () => void>());
  const lastProgress = useRef(new Map<string, number>());
  const peerId = route.params.memberId ?? conversationPeer?.memberId ?? conversation?.member_id ?? null;
  const peer = peerId ? chat.peerFor(peerId) : undefined;

  // Highest server_sequence fetched with GET .../messages. Only fetches move
  // it: a sent message's sequence could skip past one still unseen.
  const lastSequence = useRef(0);
  const [olderCursor, setOlderCursor] = useState<string>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const olderRequest = useRef<AbortController | null>(null);
  const reloadingHistory = useRef(false);
  const lastReadSequence = useRef(0);
  // Forward-only paging can't see deletions of older messages. Refresh the
  // history when a deletion or reconnect invalidates it.
  const needsFullReload = useRef(true);
  // Ticks: fetch the header again (it carries delivered/read through).
  const needsHeader = useRef(false);
  const syncRequest = useRef<AbortController | null>(null);
  const syncAgain = useRef(false);
  const activeConversation = useRef(conversationId);
  activeConversation.current = conversationId;
  const scrollRef = useRef<FlatList<ThreadRow>>(null);
  const stickToLatest = useRef(true);
  // A message that looked abusive, waiting for "Edit" or "Send anyway".
  const [offensiveDraft, setOffensiveDraft] = useState<string | null>(null);
  // Their messages that looked abusive and were tapped open.
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const reveal = (id: string) => setRevealed((current) => new Set(current).add(id));
  const hiddenFor = (id: string, from: 'me' | 'them', body?: string) => from === 'them' && !revealed.has(id) && isOffensive(body ?? '');
  const firstVisibleDay = useRef<string | null>(null);
  const onViewableItemsChanged = useRef<NonNullable<FlatListProps<ThreadRow>['onViewableItemsChanged']>>(({ viewableItems }) => {
    const first = viewableItems[viewableItems.length - 1]?.item;
    firstVisibleDay.current = first?.kind === 'msg' ? formatDayLabel(first.at) : null;
  }).current;
  const [floatingDay, setFloatingDay] = useState<string | null>(null);
  const floatTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (floatTimer.current) clearTimeout(floatTimer.current);
  }, []);

  const handleUnavailable = useCallback((e: unknown) => {
    const code = errorCode(e);
    if (code === 'CONVERSATION_NOT_FOUND' || code === 'CONVERSATION_FORBIDDEN') {
      setUnavailable("This conversation isn't available any more.");
      return true;
    }
    return false;
  }, []);

  // Pages forward from `after` until a short page.
  const fetchFrom = useCallback(
    async (after: number, signal: AbortSignal) => {
      const all: ChatMessage[] = [];
      let from = after;
      for (;;) {
        const page = await coreApi.listMessages(conversationId, from, PAGE_SIZE, { signal });
        if (!Array.isArray(page) || (page.length > 0 && !(page[page.length - 1].server_sequence > from))) {
          throw new ApiError(200, INVALID_RESPONSE, 'Invalid chat page');
        }
        all.push(...page);
        if (page.length > 0) from = page[page.length - 1].server_sequence;
        if (page.length < PAGE_SIZE) return { messages: all, last: from };
      }
    },
    [conversationId]
  );

  const fetchHistory = useCallback(async (signal: AbortSignal, cursor?: string) => {
    const page = await coreApi.listMessageHistory(conversationId, HISTORY_PAGE_SIZE, cursor, { signal });
    if (!Array.isArray(page?.items) || typeof page.has_more !== 'boolean' ||
        (page.has_more && (!page.next_cursor || page.next_cursor === cursor || !page.items.length)) ||
        page.items.some((message, i, items) => message?.conversation_id !== conversationId ||
          !(message.server_sequence > 0) || (i > 0 && items[i - 1].server_sequence <= message.server_sequence))) {
      throw new ApiError(200, INVALID_RESPONSE, 'Invalid chat history page');
    }
    return page;
  }, [conversationId]);

  async function loadOlder() {
    if (!olderCursor || olderRequest.current || reloadingHistory.current || needsFullReload.current || unavailable ||
        !myId || getMemberId() !== myId) return;
    const controller = new AbortController();
    olderRequest.current = controller;
    setLoadingOlder(true);
    setOlderError(false);
    try {
      const page = await fetchHistory(controller.signal, olderCursor);
      if (controller.signal.aborted || activeConversation.current !== conversationId || getMemberId() !== myId) return;
      setMessages((current) => mergeMessages([...page.items].reverse(), current ?? []));
      setOlderCursor(page.has_more ? page.next_cursor : undefined);
    } catch (e) {
      if (!controller.signal.aborted && activeConversation.current === conversationId && getMemberId() === myId &&
          !handleUnavailable(e)) setOlderError(true);
    } finally {
      if (olderRequest.current === controller) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
  }

  // Mirrors `outbox` for retries started from a poll.
  const outboxRef = useRef<Outgoing[]>([]);
  outboxRef.current = outbox;
  const deliverRef = useRef<(item: Outgoing) => void>(() => {});
  const lastRetriedAttachment = useRef<string | null>(null);
  const discarding = useRef(new Set<string>());

  useEffect(() => {
    if (!myId || !conversationId) return;
    let mounted = true;
    loadPendingText(myId, conversationId).then((saved) => {
      if (!mounted) return;
      setOutbox((current) => [...saved.filter((item) => !current.some((other) => other.message_id === item.message_id)), ...current]);
    }).catch(() => {
      if (mounted) setOutboxError("Couldn't restore messages waiting to send on this device.");
    });
    return () => { mounted = false; };
  }, [myId, conversationId]);

  const sync = useCallback(async (): Promise<void> => {
    if (unavailable || !conversationId || !myId || getMemberId() !== myId) return;
    if (syncRequest.current) {
      syncAgain.current = true;
      return;
    }
    const controller = new AbortController();
    syncRequest.current = controller;
    const reload = needsFullReload.current;
    const refreshHeader = needsHeader.current;
    needsHeader.current = false;
    let received: ChatMessage[];
    try {
      if (reload) {
        needsFullReload.current = false;
        reloadingHistory.current = true;
        olderRequest.current?.abort();
        olderRequest.current = null;
        setLoadingOlder(false);
        setOlderError(false);
        const historyRequest = fetchHistory(controller.signal).then((page: MessageHistoryPage) => ({
          messages: [...page.items].reverse(),
          last: page.items[0]?.server_sequence ?? 0,
          cursor: page.has_more ? page.next_cursor : undefined,
        })).catch(async (e) => {
          // Older Core deployments only expose the forward endpoint.
          if (e instanceof ApiError && e.code === 'HTTP_404') {
            return { ...await fetchFrom(0, controller.signal), cursor: undefined };
          }
          throw e;
        });
        const headerRequest = coreApi.getConversation(conversationId, { signal: controller.signal }).then((header) => {
          if (header?.conversation_id !== conversationId) throw new ApiError(200, INVALID_RESPONSE, 'Unexpected conversation');
          if (!controller.signal.aborted && activeConversation.current === conversationId && getMemberId() === myId) {
            setConversation(header);
            const latest = header.last_message;
            if (latest) setMessages((current) => current ?? [latest]);
          }
          return header;
        });
        const [, history] = await Promise.all([headerRequest, historyRequest]);
        if (controller.signal.aborted || activeConversation.current !== conversationId || getMemberId() !== myId) return;
        setMessages((current) => mergeMessages(
          history.messages,
          (current ?? []).filter((message) => message.server_sequence > history.last)
        ));
        lastSequence.current = history.last;
        setOlderCursor(history.cursor);
        received = history.messages;
      } else {
        const [fresh, header] = await Promise.all([
          fetchFrom(lastSequence.current, controller.signal),
          refreshHeader ? coreApi.getConversation(conversationId, { signal: controller.signal }) : Promise.resolve(null),
        ]);
        if (controller.signal.aborted || activeConversation.current !== conversationId || getMemberId() !== myId) return;
        if (header) setConversation(header);
        lastSequence.current = fresh.last;
        if (fresh.messages.length > 0) setMessages((current) => mergeMessages(current ?? [], fresh.messages));
        received = fresh.messages;
      }
      setLoadError(null);
      setNetworkDown(false);
      // Ol-ga answers again: send what's still waiting, same IDs and keys.
      const confirmed = new Set(received.map((message) => message.message_id));
      const pending = outboxRef.current.filter((o) => o.status === 'pending' && !confirmed.has(o.message_id) &&
        !discarding.current.has(o.message_id));
      pending.filter((o) => !o.file).forEach((o) => deliverRef.current(o));
      const attachments = pending.filter((o) => o.file);
      if (attachments.length && !attachments.some((o) => sending.has(o.message_id))) {
        const previous = attachments.findIndex((o) => o.message_id === lastRetriedAttachment.current);
        const attachment = attachments[(previous + 1) % attachments.length];
        lastRetriedAttachment.current = attachment.message_id;
        deliverRef.current(attachment);
      }
    } catch (e) {
      if (controller.signal.aborted || activeConversation.current !== conversationId ||
          getMemberId() !== myId || (e instanceof ApiError && e.code === REQUEST_CANCELLED)) return;
      if (reload || lastSequence.current === 0) needsFullReload.current = true;
      if (refreshHeader) needsHeader.current = true;
      if (handleUnavailable(e)) return;
      if (__DEV__) console.warn(`Conversation sync failed (${errorCode(e)})`);
      const offline = isOffline(e);
      setNetworkDown(offline);
      setLoadError(offline ? null : "Couldn't refresh messages.");
    } finally {
      if (syncRequest.current === controller) {
        reloadingHistory.current = false;
        syncRequest.current = null;
        const again = syncAgain.current;
        syncAgain.current = false;
        const retry = again && !controller.signal.aborted && activeConversation.current === conversationId;
        controller.abort();
        if (retry) void sync();
      }
    }
  }, [conversationId, fetchFrom, fetchHistory, handleUnavailable, myId, unavailable]);

  // A Bluetooth peer can gain a conversation ID while focused. Restart the
  // focus effect on either change so the old thread's reads are cancelled.
  const focusedThread = useMemo(() => ({ peerId, conversationId }), [peerId, conversationId]);
  const { setActivePeer } = chat;
  useFocusEffect(
    useCallback(() => {
      setActivePeer(focusedThread.peerId);
      // Attachments still being scanned ("Processing…") are asked again.
      retryDownloads();
      return () => {
        syncAgain.current = false;
        if (reloadingHistory.current) needsFullReload.current = true;
        else if (syncRequest.current) needsHeader.current = true;
        syncRequest.current?.abort();
        syncRequest.current = null;
        olderRequest.current?.abort();
        olderRequest.current = null;
        reloadingHistory.current = false;
        setLoadingOlder(false);
        setActivePeer(null);
        stopTypingRef.current();
        stopPlayback();
        if (recordingRef.current) {
          recordingRef.current = false;
          setRecordingMs(null);
          cancelRecording();
        }
      };
    }, [setActivePeer, focusedThread])
  );
  // Nearby noticed Ol-ga answering again: catch up from the last sequence.
  const wasOnline = useRef(online);
  useEffect(() => {
    const cameBack = online && wasOnline.current === false;
    wasOnline.current = online;
    if (!online) return;
    setNetworkDown(false);
    if (cameBack && isFocused) sync();
  }, [online, isFocused, sync]);
  usePollWhileFocused(sync, CHAT_MESSAGE_POLL_MS);

  // Realtime: something changed in this conversation, or the connection came
  // back (null). Fetch over REST; the event itself holds no message.
  useChatEvents((event) => {
    if (event && event.data.conversation_id !== conversationId) return;
    if (!event || event.event_type === 'MessageDeleted.v1') needsFullReload.current = true;
    if (event?.event_type === 'ConversationRead.v1') needsHeader.current = true;
    if (!isFocused) return;
    if (event?.event_type === 'TypingStarted.v1') {
      if (event.data.member_id && event.data.member_id !== myId) showTyping(event.data.expires_at);
      return;
    }
    // Their message is here: they've stopped typing.
    if (event?.event_type === 'MessageCreated.v1' && event.data.sender_member_id !== myId) stopTyping();
    sync();
  });

  // Server-confirmed messages drop out of the outbox.
  useEffect(() => {
    if (!messages) return;
    const confirmed = new Set(messages.map((m) => m.message_id));
    setOutbox((current) =>
      current.some((o) => confirmed.has(o.message_id)) ? current.filter((o) => !confirmed.has(o.message_id)) : current
    );
    if (myId && conversationId && outboxRef.current.some((item) => confirmed.has(item.message_id))) {
      void removePendingText(myId, conversationId, confirmed).catch(() => {
        setOutboxError("Couldn't update this device’s message queue.");
      });
    }
  }, [messages, myId, conversationId, outbox]);

  // Read: on open and whenever a new message from the other member shows
  // up, mark up to the newest visible message (no per-message receipts).
  useEffect(() => {
    if (!isFocused || !messages || messages.length === 0 || !myId) return;
    const newestTheirs = [...messages].reverse().find((m) => m.sender_member_id !== myId);
    if (!newestTheirs || newestTheirs.server_sequence <= lastReadSequence.current) return;
    const newest = messages[messages.length - 1];
    lastReadSequence.current = newest.server_sequence;
    coreApi
      .markConversationRead(conversationId, newest.message_id)
      .then(setConversation)
      .catch((e) => {
        lastReadSequence.current = 0; // try again on the next poll
        if (__DEV__) console.warn(`Mark read failed (${errorCode(e)})`);
      });
  }, [messages, isFocused, myId, conversationId]);

  function stopTyping() {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = null;
    setTheyType(false);
  }
  const stopTypingRef = useRef(stopTyping);
  stopTypingRef.current = stopTyping;

  // Each event extends the timer. expires_at is the server's clock; if the
  // phone's disagrees by much, a short fixed time instead.
  function showTyping(expiresAt?: string) {
    let ms = expiresAt ? Date.parse(expiresAt) - Date.now() : NaN;
    if (!(ms > 0 && ms <= 15000)) ms = TYPING_FALLBACK_MS;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, ms);
    setTheyType(true);
  }

  // A new message from them also ends "typing…" (no realtime event needed).
  const newestTheirsId = [...(messages ?? [])].reverse().find((m) => m.sender_member_id !== myId)?.message_id;
  const seenTheirs = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (seenTheirs.current !== undefined && newestTheirsId !== seenTheirs.current) stopTypingRef.current();
    seenTheirs.current = newestTheirsId;
  }, [newestTheirsId]);

  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (noteTimer.current) clearTimeout(noteTimer.current);
      aborts.current.forEach((abort) => abort());
    },
    []
  );

  function changeDraft(text: string) {
    setDraft(text);
    const now = Date.now();
    if (!text.trim() || !canSendOnline || now - lastTypingSent.current < TYPING_EVERY_MS) return;
    lastTypingSent.current = now;
    coreApi.sendTyping(conversationId).catch(() => {});
  }

  function showNote(note: string) {
    setComposerNote(note);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setComposerNote(null), NOTE_FOR_MS);
  }

  const updateOutgoing = (id: string, change: Partial<Outgoing>) => {
    setOutbox((current) => current.map((o) => (o.message_id === id ? { ...o, ...change } : o)));
  };
  const patchOutgoing = (id: string, change: Partial<Outgoing>) => {
    updateOutgoing(id, change);
    if (myId && conversationId) {
      void patchPendingText(myId, conversationId, id, change).catch(() => {
        setOutboxError("Couldn't update this device’s message queue.");
      });
    }
  };
  const dropOutgoing = (id: string) => {
    if (myId && conversationId) {
      if (discarding.current.has(id)) return;
      discarding.current.add(id);
      void removePendingText(myId, conversationId, new Set([id])).then(() => {
        setOutbox((current) => current.filter((o) => o.message_id !== id));
      }).catch(() => setOutboxError("Couldn't remove the message from this device’s queue."))
        .finally(() => discarding.current.delete(id));
      return;
    }
    setOutbox((current) => current.filter((o) => o.message_id !== id));
  };

  async function deliver(item: Outgoing) {
    if (!myId || getMemberId() !== myId || sending.has(item.message_id) || discarding.current.has(item.message_id)) return;
    sending.add(item.message_id);
    patchOutgoing(item.message_id, { status: 'pending', errorText: undefined });
    let uploading = false;
    try {
      let file = item.file;
      if (file && !file.fileAssetId) {
        uploading = true;
        let cancelled = false;
        let abortUpload: (() => void) | undefined;
        let staged: Awaited<ReturnType<typeof openStagedAttachment>> | undefined;
        aborts.current.set(item.message_id, () => {
          cancelled = true;
          abortUpload?.();
        });
        try {
          staged = await openStagedAttachment(item.message_id, file.local, file.staging);
          if (cancelled) throw new ApiError(0, 'ABORTED', 'Upload cancelled');
          if (getMemberId() !== myId) return;
          const upload = uploadAttachment(conversationId, staged.local, file.uploadKey, (fraction) => {
            const pct = Math.round(fraction * 100);
            if (lastProgress.current.get(item.message_id) === pct) return;
            lastProgress.current.set(item.message_id, pct);
            setOutbox((current) =>
              current.map((o) => (o.message_id === item.message_id && o.file ? { ...o, file: { ...o.file, progress: fraction } } : o))
            );
          });
          abortUpload = upload.abort;
          const uploaded = await upload.done;
          uploading = false;
          if (cancelled) throw new ApiError(0, 'ABORTED', 'Upload cancelled');
          if (file.local.uri && getMemberId() === myId) rememberSent(uploaded.file_asset_id, file.local);
          file = { ...file, fileAssetId: uploaded.file_asset_id, progress: 1 };
          await patchPendingText(myId, conversationId, item.message_id, { file });
          updateOutgoing(item.message_id, { file });
          if (cancelled) throw new ApiError(0, 'ABORTED', 'Upload cancelled');
        } finally {
          abortUpload = undefined;
          aborts.current.delete(item.message_id);
          lastProgress.current.delete(item.message_id);
          await staged?.release();
        }
      }
      if (getMemberId() !== myId) return;
      const sent = await coreApi.sendMessage(
        conversationId,
        file?.fileAssetId
          ? {
              message_id: item.message_id,
              message_type: 'FILE',
              file_asset_id: file.fileAssetId,
              ...(item.body ? { body: item.body } : {}),
              client_sent_at: item.client_sent_at,
            }
          : {
              message_id: item.message_id,
              body: item.body,
              message_type: 'TEXT',
              client_sent_at: item.client_sent_at,
            },
        { idempotencyKey: item.idempotencyKey }
      );
      // The 201 is authoritative: upsert by message_id.
      if (sent?.message_id !== item.message_id || sent.conversation_id !== conversationId) {
        throw new ApiError(200, INVALID_RESPONSE, 'Unexpected sent message');
      }
      dropOutgoing(item.message_id);
      if (activeConversation.current === conversationId) setMessages((current) => mergeMessages(current ?? [], [sent]));
    } catch (e) {
      if (__DEV__) console.warn(`Send failed (${errorCode(e)})`);
      const status = e instanceof ApiError ? e.status : -1;
      const code = errorCode(e);
      const correlationId = e instanceof ApiError ? e.correlationId : undefined;
      if (item.file) {
        // Cancelled by the member.
        if (code === 'ABORTED') {
          dropOutgoing(item.message_id);
          return;
        }
        if (e instanceof StagedAttachmentUnavailable) {
          patchOutgoing(item.message_id, { status: 'failed', retryable: false, errorText: 'This attachment is no longer on this device. Attach it again to send.' });
          return;
        }
        // Check for a matching message before clearing the queue.
        if (code === 'ATTACHMENT_ALREADY_USED') {
          patchOutgoing(item.message_id, { status: 'failed', retryable: false, errorText: "Couldn't confirm this attachment was sent." });
          sync();
          return;
        }
        // The upload expired (24 h) or isn't usable: upload again, new key.
        // Stays pending, so the next poll sends it.
        if (code === 'ATTACHMENT_NOT_AVAILABLE' || code === 'ATTACHMENT_NOT_FOUND') {
          const attempts = item.attempts + 1;
          const change: Partial<Outgoing> = {
            attempts,
            correlationId,
            status: attempts < MAX_SERVER_ERROR_ATTEMPTS ? 'pending' : 'failed',
            file: { ...item.file, fileAssetId: undefined, uploadKey: newIdempotencyKey(), progress: undefined },
          };
          try {
            await patchPendingText(myId, conversationId, item.message_id, change);
            updateOutgoing(item.message_id, change);
          } catch {
            patchOutgoing(item.message_id, { status: 'failed', errorText: 'Couldn’t prepare this attachment to retry.' });
          }
          return;
        }
        const refused = attachmentError(e);
        if (refused) {
          patchOutgoing(item.message_id, { status: 'failed', correlationId, retryable: false, errorText: refused });
          return;
        }
      }
      // No internet: the same message goes over Bluetooth (and to Ol-ga later).
      // Files can't go over Bluetooth: they wait for Ol-ga instead.
      if (isOffline(e) && !item.file && item.body.length <= MAX_NEARBY_BODY && peerId && chat.peerFor(peerId)) {
        setNetworkDown(true);
        chat.sendNearby(peerId, item.body, {
          id: item.message_id,
          key: item.idempotencyKey,
          sentAt: item.client_sent_at,
        });
        return;
      }
      // Timeout, no answer or Ol-ga starting up: stays pending, the next poll
      // sends it again unchanged.
      if (isOffline(e) || status === 502 || status === 503 || status === 504 || code === INVALID_RESPONSE) {
        if (isOffline(e)) setNetworkDown(true);
        patchOutgoing(item.message_id, { correlationId });
        return;
      }
      // A concurrent upload can create the asset row first. Retry the same key.
      if (status === 500 || (uploading && code === 'RESOURCE_CONFLICT')) {
        const attempts = item.attempts + 1;
        patchOutgoing(item.message_id, { attempts, correlationId, status: attempts < MAX_SERVER_ERROR_ATTEMPTS ? 'pending' : 'failed' });
        return;
      }
      // The key conflicts. Only an actual matching server message confirms delivery.
      if (code === 'IDEMPOTENCY_KEY_REUSED') {
        patchOutgoing(item.message_id, { status: 'failed', retryable: false, errorText: "Couldn't confirm this message." });
        void sync();
        return;
      }
      patchOutgoing(item.message_id, { status: 'failed', correlationId, retryable: code !== 'IDEMPOTENCY_KEY_REQUIRED' });
      if (handleUnavailable(e)) return;
      // can_send may have changed (blocked, closed): refresh the header.
      if (status === 403)
        coreApi
          .getConversation(conversationId)
          .then(setConversation)
          .catch(() => {});
    } finally {
      sending.delete(item.message_id);
    }
  }
  deliverRef.current = deliver;

  // A nudge, not a block: abusive-looking text asks first (works offline too).
  function send(body: string) {
    if (isOffensive(body)) setOffensiveDraft(body);
    else void sendNow(body);
  }

  async function sendNow(body: string) {
    if (!conversationId) {
      if (!peerId || !chat.sendNearby(peerId, body)) {
        setDraft((current) => current || body);
        showNote('This message couldn’t be queued. Try again when Nearby is available.');
      }
      return;
    }
    const item: Outgoing = {
      message_id: newIdempotencyKey(),
      idempotencyKey: newIdempotencyKey(),
      body,
      client_sent_at: new Date().toISOString(),
      status: 'pending',
      attempts: 0,
      retryable: true,
    };
    try {
      if (!myId || getMemberId() !== myId) throw new Error('No chat session');
      await queuePendingText(myId, conversationId, item);
    } catch {
      setDraft((current) => current || body);
      showNote('Couldn’t save this message to send. Your text is still here.');
      return;
    }
    if (getMemberId() !== myId || activeConversation.current !== conversationId) return;
    setOutbox((current) => [...current, item]);
    if (canSendOnline) void deliver(item);
    else if (peerId && body.length <= MAX_NEARBY_BODY) {
      chat.sendNearby(peerId, body, { id: item.message_id, key: item.idempotencyKey, sentAt: item.client_sent_at });
    }
  }

  // A photo, PDF or voice note; whatever is typed goes with it as the caption.
  async function sendFile(local: LocalFile) {
    const problem = checkFile(local);
    if (problem) {
      showNote(problem);
      return;
    }
    const caption = local.type.startsWith('audio/') ? '' : draft.trim();
    const item: Outgoing = {
      message_id: newIdempotencyKey(),
      idempotencyKey: newIdempotencyKey(),
      body: caption,
      client_sent_at: new Date().toISOString(),
      status: 'pending',
      attempts: 0,
      retryable: true,
    };
    try {
      if (!myId || getMemberId() !== myId || !conversationId) throw new Error('No chat session');
      item.file = await queuePendingAttachment(myId, conversationId, item, local, newIdempotencyKey());
    } catch {
      showNote('Couldn’t save this attachment to send. Try attaching it again.');
      return;
    }
    if (getMemberId() !== myId || activeConversation.current !== conversationId) return;
    if (caption) setDraft((current) => current === draft ? '' : current);
    setOutbox((current) => [...current, item]);
    if (canSendOnline) void deliver(item);
  }

  function cancelUpload(item: Outgoing) {
    const abort = aborts.current.get(item.message_id);
    if (abort) abort();
    else dropOutgoing(item.message_id);
  }

  async function attach(pickFile: () => Promise<PickResult>) {
    setSheet(null);
    // Let the sheet slide away before the picker comes up.
    await new Promise<void>((resolve) => setTimeout(() => resolve(), 300));
    const result = await pickFile();
    if (!result) return;
    if ('error' in result) showNote(result.error);
    else sendFile(result.file);
  }

  // Hold the mic: record while held, send on release.
  async function recordStart() {
    if (!canSendOnline || recordingRef.current) return;
    wantsRecording.current = true;
    const allowed = await askMicrophone();
    if (!allowed) {
      showNote('Allow microphone access in Settings to send voice messages.');
      return;
    }
    // Let go while the permission prompt was up.
    if (!wantsRecording.current) return;
    recordingRef.current = true;
    stopPlayback();
    setRecordingMs(0);
    try {
      // A tick can still arrive just after release: ignore it, or the
      // recording pill comes back.
      await startRecording(
        (ms) => {
          if (recordingRef.current) setRecordingMs(ms);
        },
        () => recordEnd(false)
      );
    } catch {
      recordingRef.current = false;
      setRecordingMs(null);
      showNote('Couldn’t start recording. Please try again.');
    }
  }

  async function recordEnd(cancelled: boolean) {
    wantsRecording.current = false;
    if (!recordingRef.current) return;
    recordingRef.current = false;
    setRecordingMs(null);
    if (cancelled) {
      cancelRecording();
      return;
    }
    const note = await stopRecording().catch(() => null);
    if (note) sendFile(note);
    else showNote('Hold to record, release to send.');
  }

  function openSheet(next: Sheet) {
    setSheetError(null);
    setSheetBusy(false);
    setSheet(next);
  }

  function closeSheet() {
    if (sheetBusy) return;
    setSheet(null);
    setReportCategory(null);
    setReportNote('');
  }

  async function runSheetAction(action: () => Promise<void>, failure: (code: string) => string) {
    setSheetBusy(true);
    setSheetError(null);
    try {
      await action();
    } catch (e) {
      if (__DEV__) console.warn(`Chat action failed (${errorCode(e)})`);
      setSheetError(failure(errorCode(e)));
    } finally {
      setSheetBusy(false);
    }
  }

  function deleteMessage(message: ChatMessage, idempotencyKey: string) {
    runSheetAction(
      async () => {
        try {
          await coreApi.deleteMessage(message.message_id, { idempotencyKey });
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) throw e;
          // Gone on the server: drop it here too.
          setMessages((current) => (current ?? []).filter((m) => m.message_id !== message.message_id));
          setSheet(null);
          return;
        }
        const deletedAt = new Date().toISOString();
        setMessages((current) =>
          (current ?? []).map((m) => (m.message_id === message.message_id ? { ...m, body: undefined, deleted_at: deletedAt } : m))
        );
        setSheet(null);
      },
      (code) =>
        code === 'MESSAGE_DELETE_FORBIDDEN'
          ? 'You can only delete your own messages.'
          : "Couldn't delete the message. Try again."
    );
  }

  function submitReport(message: ChatMessage) {
    if (!reportCategory) return;
    runSheetAction(
      async () => {
        const note = reportNote.trim() || undefined;
        if (onServer.has(message.message_id) && !networkDown) {
          await coreApi.reportMessage(message.message_id, {
            category: reportCategory,
            ...(note ? { description: note } : {}),
          });
        } else {
          // Over Bluetooth, or no internet: reported as soon as Ol-ga has it.
          chat.reportMessage(message.message_id, reportCategory, note);
        }
        setSheet({ kind: 'reported' });
      },
      (code) =>
        code === 'MESSAGE_REPORT_FORBIDDEN'
          ? "You can't report this message."
          : code === 'MESSAGE_NOT_FOUND'
          ? 'This message no longer exists.'
          : code === 'MESSAGE_REPORT_INVALID'
          ? 'Check the report and try again.'
          : "Couldn't send the report. Try again."
    );
  }

  function block() {
    const target = conversation?.member_id ?? peerId;
    if (!target) return;
    runSheetAction(
      async () => {
        // On this phone straight away (Bluetooth included); Ol-ga gets it now
        // or as soon as it can be reached.
        chat.blockPeer(target);
        // The conversation is closed to both members from now on (dev
        // answers 403 CONVERSATION_FORBIDDEN), so leave the thread.
        setSheet(null);
        setUnavailable(`You blocked ${name}. They can't message you any more.`);
      },
      () => "Couldn't block this member. Try again."
    );
  }

  function mute(ms: number | null) {
    runSheetAction(
      async () => {
        setConversation(await coreApi.muteConversation(conversationId, ms === null ? null : new Date(Date.now() + ms).toISOString()));
        setSheet(null);
      },
      () => "Couldn't update notifications. Try again."
    );
  }

  // ✓ / ✓✓ / seen for my messages, from the header's through-sequences.
  const deliveredThrough = conversation?.other_delivered_through_sequence ?? 0;
  const readThrough = conversation?.other_read_through_sequence ?? 0;
  const tickFor = (m: ChatMessage) =>
    m.server_sequence <= readThrough ? 'read' : m.server_sequence <= deliveredThrough ? 'delivered' : 'sent';
  // Polls also refresh the header while one of mine isn't seen yet.
  const unseen = (messages ?? []).some((m) => m.sender_member_id === myId && !m.deleted_at && m.server_sequence > readThrough);
  useEffect(() => {
    if (unseen) needsHeader.current = true;
  });

  // Bluetooth messages Ol-ga doesn't have (yet), shown with the rest.
  const onServer = new Set((messages ?? []).map((m) => m.message_id));
  const local = peerId ? chat.messagesWith(peerId).filter((m) => !onServer.has(m.id)) : [];
  const nearbyIds = new Set(local.map((message) => message.id));
  const canSendOnline = Boolean(conversation?.can_send) && !networkDown;
  // Only connected members, and never where Ol-ga has closed the conversation.
  const canSendNearby = Boolean(peer) && !(conversation && !conversation.can_send);
  const canSend = canSendOnline || canSendNearby;
  const reach = peerId ? chat.reach(peerId) : 'out-of-range';

  // One list with Today / Yesterday / date sections. Ol-ga's messages go by
  // server_sequence only (`messages` is kept sorted), then Bluetooth-only
  // ones, then what's still sending, each of those by when it was written.
  // Never by clock across the groups: phone clocks drift.
  const byWritten = (a: { at: string }, b: { at: string }) => a.at.localeCompare(b.at);
  const rows: { at: string; key: string; node: () => React.ReactNode }[] = [
    ...(messages ?? []).map((m) => {
      const mine = m.sender_member_id === myId;
      const deleted = Boolean(m.deleted_at);
      return {
        at: m.created_at,
        key: m.message_id,
        node: () => (
          <ChatBubble
            person
            key={m.message_id}
            from={mine ? 'me' : 'them'}
            text={m.body ?? ''}
            media={m.attachment ? <ChatAttachment mine={mine} messageId={m.message_id} attachment={m.attachment} /> : undefined}
            deleted={deleted}
            hidden={!deleted && hiddenFor(m.message_id, mine ? 'me' : 'them', m.body)}
            onPress={!deleted && hiddenFor(m.message_id, mine ? 'me' : 'them', m.body) ? () => reveal(m.message_id) : undefined}
            time={formatClock(m.created_at)}
            tick={mine && !deleted ? tickFor(m) : undefined}
            onLongPress={deleted ? undefined : () => openSheet({ kind: mine ? 'mine' : 'theirs', message: m })}
          />
        ),
      };
    }),
    ...local
      .map((m) => ({
      at: m.sentAt,
      key: m.id,
      node: () => (
        <ChatBubble
          key={m.id}
          person
          from={m.from}
          text={m.body}
          hidden={hiddenFor(m.id, m.from, m.body)}
          onPress={hiddenFor(m.id, m.from, m.body) ? () => reveal(m.id) : undefined}
          time={localStatus(m)}
          onLongPress={
            m.from === 'them'
              ? () =>
                  openSheet({
                    kind: 'theirs',
                    message: {
                      message_id: m.id,
                      conversation_id: conversationId,
                      sender_member_id: m.peer,
                      message_type: 'TEXT',
                      body: m.body,
                      server_sequence: 0,
                      moderation_status: 'NEARBY',
                      created_at: m.sentAt,
                    },
                  })
              : undefined
          }
        />
      ),
    }))
      .sort(byWritten),
    // Until the server copy shows up; never both at once.
    ...outbox
      .filter((o) => !onServer.has(o.message_id) && !nearbyIds.has(o.message_id))
      .map((o) => ({
        at: o.client_sent_at,
        key: o.message_id,
        node: () => (
          <ChatBubble
            key={o.message_id}
            person
            from="me"
            text={o.body}
            status={o.status}
            pendingText={networkDown || !online ? 'Waiting for connection' : undefined}
            failedText={o.errorText}
            media={
              o.file ? (
                <ChatAttachment
                  mine
                  local={o.file.local}
                  progress={o.status === 'pending' && !o.file.fileAssetId ? o.file.progress ?? 0 : undefined}
                  onCancel={() => cancelUpload(o)}
                />
              ) : undefined
            }
            onRetry={o.retryable ? () => deliver({ ...o, attempts: 0 }) : undefined}
            onLongPress={o.status === 'failed' ? () => dropOutgoing(o.message_id) : undefined}
          />
        ),
      }))
      .sort(byWritten),
  ];
  const thread: ThreadRow[] = [];
  rows.forEach((r, i) => {
    if (i === 0 || dayKey(rows[i - 1].at) !== dayKey(r.at)) thread.push({ kind: 'day', key: `day-${r.key}`, label: formatDayLabel(r.at) });
    thread.push({ kind: 'msg', ...r });
  });

  // While scrolling, the day of what's at the top floats there.
  const onThreadScroll = (y: number) => {
    stickToLatest.current = y < 120;
    setFloatingDay(firstVisibleDay.current);
    if (floatTimer.current) clearTimeout(floatTimer.current);
    floatTimer.current = setTimeout(() => setFloatingDay(null), 1500);
  };

  // Auto-scroll to the newest message when something is added.
  const itemCount = (messages?.length ?? 0) + outbox.length + local.length;
  useEffect(() => {
    if (!itemCount || !stickToLatest.current) return;
    const frame = requestAnimationFrame(() => scrollRef.current?.scrollToOffset({ offset: 0, animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [itemCount]);

  const displayName = conversation?.display_name || peer?.name;
  const name = displayName || FALLBACK_NAME;
  const firstName = displayName?.split(/\s+/)[0];

  if (!conversationId && !peer && !unavailable) {
    return (
      <Screen>
        <BackHeader onBack={() => navigation.goBack()} />
        <Text style={styles.h3}>This conversation isn't available any more.</Text>
        <Button track="back_to_chat" label="Back to chat" variant="secondary" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  if (unavailable) {
    return (
      <Screen>
        <BackHeader onBack={() => navigation.goBack()} />
        <Text style={styles.h3}>{unavailable}</Text>
        <Button track="back_to_chat" label="Back to chat" variant="secondary" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  return (
    <Screen scroll={false} style={styles.ground} contentStyle={[styles.screen, { paddingBottom: 12 + bottom }]}>
      {/* Who you're talking to sits right beside the arrow. */}
      <BackHeader
          chevron
        onBack={() => navigation.goBack()}
        left={
          <Pressable track="chat_member_profile"
            style={styles.header}
            onPress={() => peerId && navigation.navigate('MemberProfile', { memberId: peerId, name: displayName, headline: conversation?.headline || peer?.headline })}
            disabled={!peerId}
            accessibilityRole="button"
            accessibilityHint="Opens their profile"
          >
            <Avatar initials={displayName ? getInitials(displayName) : '?'} size="sm" light memberId={displayName && peerId ? peerId : undefined} />
            <View style={styles.headerText}>
              <Text style={styles.h3} numberOfLines={1}>
                {conversation || peer ? name : ' '}
              </Text>
              {theyType ? (
                <Text style={styles.typing}>typing…</Text>
              ) : conversation?.muted_until ? (
                <View style={styles.mutedRow}>
                  <BellOff size={12} color={colors.muted} />
                  <Text style={styles.small}>Muted</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        }
        right={
          <Pressable track="conversation_options"
            onPress={() => (conversation || peer) && openSheet({ kind: 'menu' })}
            style={styles.menu}
            hitSlop={8}
            accessibilityLabel="Conversation options"
          >
            <EllipsisVertical size={22} color={colors.text} />
          </Pressable>
        }
      />

      {/* The chat area only: doodles and a faint Ol-ga mark behind the
          messages (never over the header or composer, never take a touch). */}
      <View style={styles.thread}>
        <View style={styles.watermark} pointerEvents="none">
          <Text style={styles.watermarkText}>Ol-ga</Text>
        </View>
        {loadError && (
          <View>
            <Text style={styles.error} accessibilityLiveRegion="polite">{loadError}</Text>
            <Button track="try_again" label="Try again" variant="secondary" small onPress={sync} />
          </View>
        )}
        {outboxError && <Text style={styles.error} accessibilityLiveRegion="polite">{outboxError}</Text>}
        <FlatList ref={scrollRef} style={styles.thread} contentContainerStyle={styles.threadContent} keyboardShouldPersistTaps="handled"
          data={thread.reverse()}
          inverted
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          keyExtractor={(item) => item.key}
          onViewableItemsChanged={onViewableItemsChanged}
          onScroll={({ nativeEvent: { contentOffset } }) => onThreadScroll(contentOffset.y)}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={64}
          ListFooterComponent={<>
          {olderCursor && (
            <View style={styles.connected}>
              {olderError && <Text style={styles.error} accessibilityLiveRegion="polite">Couldn’t load older messages.</Text>}
              <Button track="load_older_messages" label={olderError ? 'Try again' : 'Load older messages'} accessibilityLabel={loadingOlder ? 'Loading older messages' : 'Load older messages'} loading={loadingOlder} variant="secondary" small onPress={loadOlder} />
            </View>
          )}
          {!olderCursor && (conversation || peer) && (
            <View style={styles.connected}>
              <Text style={styles.eyebrow}>You're connected</Text>
              {!!metAt && <Text style={styles.metAt}>Connected at {metAt}</Text>}
              {(conversation?.headline || conversation?.role_category || peer?.headline) && (
                <Text style={styles.sub}>
                  {conversation ? [conversation.headline, conversation.role_category].filter(Boolean).join(' · ') : peer?.headline}
                </Text>
              )}
            </View>
          )}

          {messages === null && !loadError && !networkDown && conversationId !== '' && (
            <OlgaSpinner color={colors.brand} style={styles.loading} />
          )}
          {(messages?.length ?? 0) === 0 &&
            outbox.length === 0 &&
            local.length === 0 &&
            (messages !== null || networkDown || !conversationId) && (
              <Text style={[styles.sub, styles.center]}>
                {networkDown && messages === null
                  ? 'Message history isn’t available offline yet.'
                  : `No messages yet. Say hello to ${firstName ?? 'your connection'}.`}
              </Text>
            )}

          </>}
          renderItem={({ item }) => (
            item.kind === 'day' ? (
              <View style={styles.dayRow}>
                <Text style={styles.dayChip}>{item.label}</Text>
              </View>
            ) : (
              item.node()
            )
          )}
        />
        {floatingDay && (
          <View style={styles.floatingDay} pointerEvents="none">
            <Text style={styles.dayChip}>{floatingDay}</Text>
          </View>
        )}
      </View>

      <View style={styles.composerBar}>
        {conversation && !conversation.can_send && <Text style={styles.note}>{cantSendNote(conversation)}</Text>}
        {!canSendOnline && canSendNearby && (
          <View style={styles.nearbyNote}>
            <Text style={styles.noteSmall} numberOfLines={1}>
              {nearbyNote(reach, firstName ?? 'them')}
              {reach === 'ready' && (
                <View style={styles.lock}>
                  <Lock size={10} color={colors.muted} strokeWidth={2.2} />
                </View>
              )}
            </Text>
            {reach === 'key-changed' && peerId && <Pill track="trust_new_phone" label="Trust new phone" tone="active" onPress={() => chat.trustNewKey(peerId)} />}
          </View>
        )}
        {/* Quick replies sit right above the input, and step aside while typing. */}
        {canSend && !draft.trim() && recordingMs === null && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.quickReplies}>
            {QUICK_REPLIES.map((q) => (
              <Pill track="quick_reply" key={q.label} label={q.label} tone="white" onPress={() => setDraft(q.text)} />
            ))}
          </ScrollView>
        )}
        {composerNote && <Text style={styles.note}>{composerNote}</Text>}
        <ChatComposer
          placeholder={firstName ? `Message ${firstName}…` : 'Message…'}
          value={draft}
          onChangeText={changeDraft}
          onSubmit={send}
          disabled={!canSend}
          maxLength={canSendOnline ? MAX_BODY : MAX_NEARBY_BODY}
          // Files and voice notes need Ol-ga (never over Bluetooth).
          onAttach={canSendOnline ? () => openSheet({ kind: 'attach' }) : undefined}
          onRecordStart={canSendOnline ? recordStart : undefined}
          onRecordEnd={canSendOnline ? recordEnd : undefined}
          recordingMs={recordingMs}
        />
      </View>

      <ConfirmDialog
        visible={offensiveDraft !== null}
        icon={ShieldAlert}
        title="This might come across as offensive"
        message="Ol-ga is for professional connections. Edit your message?"
        primaryLabel="Edit message"
        onPrimary={() => {
          setDraft(offensiveDraft ?? '');
          setOffensiveDraft(null);
        }}
        secondaryLabel="Send anyway"
        onSecondary={() => {
          const body = offensiveDraft;
          setOffensiveDraft(null);
          if (body) void sendNow(body);
        }}
        onDismiss={() => {
          setDraft(offensiveDraft ?? '');
          setOffensiveDraft(null);
        }}
      />

      <BottomSheet visible={sheet !== null} onClose={closeSheet} title={sheetTitle(sheet, name)} subtitle={sheetSubtitle(sheet, name)}>
        {sheet?.kind === 'mine' && (
          <SheetGroup>
            <SheetOption track="delete_message"
              label="Delete message"
              danger
              onPress={() => openSheet({ kind: 'confirmDelete', message: sheet.message, idempotencyKey: newIdempotencyKey() })}
            />
          </SheetGroup>
        )}
        {sheet?.kind === 'confirmDelete' && (
          <>
            <Button track="delete" label="Delete" variant="danger" loading={sheetBusy} onPress={() => deleteMessage(sheet.message, sheet.idempotencyKey)} />
            <Button track="cancel" label="Cancel" variant="secondary" disabled={sheetBusy} onPress={closeSheet} />
          </>
        )}
        {sheet?.kind === 'theirs' && (
          <SheetGroup>
            <SheetOption track="report_message" label="Report message" onPress={() => openSheet({ kind: 'report', message: sheet.message })} />
            <SheetOption track="block" label={`Block ${firstName ?? 'this member'}`} danger onPress={() => openSheet({ kind: 'confirmBlock' })} />
          </SheetGroup>
        )}
        {sheet?.kind === 'report' && (
          <>
            <SheetChoices options={REPORT_CATEGORIES} value={reportCategory} onChange={setReportCategory} />
            <TextInput
              value={reportNote}
              onChangeText={setReportNote}
              placeholder="Add a note (optional)"
              placeholderTextColor={colors.muted}
              style={styles.noteInput}
              multiline
              maxLength={MAX_REPORT_NOTE}
            />
            <Button track="send_report" label="Send report" loading={sheetBusy} disabled={!reportCategory} onPress={() => submitReport(sheet.message)} />
          </>
        )}
        {sheet?.kind === 'reported' && (
          <>
            <Button track="done" label="Done" onPress={closeSheet} />
            {conversation?.can_send && (
              <Button track="block"
                label={`Block ${firstName ?? 'this member'}`}
                variant="secondary"
                onPress={() => openSheet({ kind: 'confirmBlock' })}
              />
            )}
          </>
        )}
        {sheet?.kind === 'confirmBlock' && (
          <>
            <Button track="block" label="Block" variant="danger" loading={sheetBusy} onPress={block} />
            <Button track="cancel" label="Cancel" variant="secondary" disabled={sheetBusy} onPress={closeSheet} />
          </>
        )}
        {sheet?.kind === 'menu' && (
          <SheetGroup>
            {conversation && !networkDown && <SheetOption track="mute_notifications" label="Mute notifications" onPress={() => openSheet({ kind: 'mute' })} />}
            {peerId && (
              <SheetOption track="report"
                label={`Report ${firstName ?? 'this member'}`}
                onPress={() => {
                  closeSheet();
                  // Let this sheet slide away before the report sheet comes up.
                  setTimeout(() => setReportingMember(true), 300);
                }}
              />
            )}
            <SheetOption track="block" label={`Block ${firstName ?? 'this member'}`} danger onPress={() => openSheet({ kind: 'confirmBlock' })} />
          </SheetGroup>
        )}
        {sheet?.kind === 'attach' && (
          <SheetGroup>
            <SheetOption track="take_a_photo" label="Take a photo" onPress={() => attach(() => pickPhoto('camera'))} />
            <SheetOption track="choose_a_photo" label="Choose a photo" onPress={() => attach(() => pickPhoto('library'))} />
            <SheetOption track="pdf_document" label="PDF document" onPress={() => attach(pickPdf)} />
          </SheetGroup>
        )}
        {sheet?.kind === 'mute' && (
          <SheetGroup>
            {MUTE_OPTIONS.map((o) => (
              <SheetOption track="mute_choice" key={o.label} label={o.label} onPress={() => mute(o.ms)} />
            ))}
            {conversation?.muted_until && <SheetOption track="unmute" label="Unmute" onPress={() => mute(null)} />}
          </SheetGroup>
        )}
        {sheetError && <Text style={styles.error}>{sheetError}</Text>}
      </BottomSheet>

      {peerId && (
        <ReportMemberSheet
          visible={reportingMember}
          onClose={() => setReportingMember(false)}
          target={{ memberId: peerId }}
          who={firstName ?? displayName}
        />
      )}
    </Screen>
  );
}

function sheetTitle(sheet: Sheet | null, name: string) {
  switch (sheet?.kind) {
    case 'mine':
    case 'theirs':
      return 'Message';
    case 'confirmDelete':
      return 'Delete this message?';
    case 'report':
      return 'Report message';
    case 'reported':
      return 'Thanks, our team will review it';
    case 'confirmBlock':
      return `Block ${name}?`;
    case 'mute':
      return 'Mute conversation';
    case 'attach':
      return 'Send';
    case 'menu':
      return name;
    default:
      return undefined;
  }
}

function sheetSubtitle(sheet: Sheet | null, name: string) {
  switch (sheet?.kind) {
    case 'confirmDelete':
      return 'It will show as "This message was deleted" for both of you.';
    case 'report':
      return 'Why are you reporting this message? Only our team sees your report.';
    case 'reported':
      return `${name} won't know you reported this message.`;
    case 'confirmBlock':
      return "They won't be able to message you, and they won't be told you blocked them.";
    case 'mute':
      return "You won't be notified about new messages while muted.";
    case 'attach':
      return 'Photos and PDFs up to 10 MB. Anything typed goes with it as a caption.';
    default:
      return undefined;
  }
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, paddingBottom: 12 },
    ground: { backgroundColor: colors.chatGround },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginLeft: -8,
    },
    watermark: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Thin, not bold: a mark in the background, not a heading.
    watermarkText: {
      fontFamily: Platform.OS === 'android' ? 'sans-serif-thin' : fonts.bodyRegular,
      fontSize: 72,
      fontWeight: '200',
      color: colors.text,
      opacity: 0.07,
    },
    headerText: { flex: 1 },
    mutedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    // Just the three vertical dots, the tap area stays 38 x 38.
    menu: { width: 38, height: 38, marginRight: -10, alignItems: 'center', justifyContent: 'center' },
    eyebrow: {
      fontFamily: fonts.monoBold,
      fontSize: 11,
      letterSpacing: 1.5,
      textTransform: 'uppercase',
      color: colors.text,
      fontWeight: semibold,
    },
    h3: {
      fontFamily: fonts.headingBold,
      fontSize: 16,
      fontWeight: semibold,
      color: colors.text,
    },
    sub: { fontSize: 14, lineHeight: 20, color: colors.muted, marginTop: 6 },
    small: { fontSize: 12, color: colors.muted },
    typing: { fontSize: 12, color: colors.brand, marginTop: 2 },
    center: { textAlign: 'center', marginTop: 18 },
    error: { fontSize: 14, color: colors.danger },
    loading: { marginTop: 24 },
    thread: { flex: 1 },
    dayRow: { alignItems: 'center', marginVertical: 4 },
    dayChip: {
      fontSize: 11,
      fontWeight: semibold,
      color: colors.muted,
      backgroundColor: colors.surface,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 4,
      overflow: 'hidden',
    },
    floatingDay: { position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center' },
    threadContent: { gap: 10, paddingBottom: 12 },
    metAt: { fontSize: 13, color: colors.text, marginTop: 2 },
    connected: {
      backgroundColor: colors.accentSoft,
      borderRadius: radius.lg,
      padding: 16,
      marginBottom: 8,
    },
    quickReplies: { flexDirection: 'row', gap: 8, paddingHorizontal: 2 },
    composerBar: {
      gap: 8,
      borderTopWidth: 1,
      borderTopColor: colors.line,
      paddingTop: 10,
    },
    note: { fontSize: 13, color: colors.muted, textAlign: 'center' },
    nearbyNote: { alignItems: 'center', gap: 8 },
    noteSmall: { fontSize: 10, color: colors.muted, textAlign: 'center' },
    lock: { paddingLeft: 3, transform: [{ translateY: 1 }] },
    noteInput: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radius.md,
      padding: 12,
      minHeight: 72,
      color: colors.text,
      fontSize: 14,
      textAlignVertical: 'top',
    },
  });
