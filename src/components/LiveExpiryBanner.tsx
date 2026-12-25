import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { getMemberId } from '../api/client';
import { readCachedValue, saveLiveReminder } from '../api/offlineCache';
import { useAuth } from '../context/AuthContext';
import { isRegistered, useEvents } from '../context/EventsContext';
import { useLive } from '../context/LiveContext';
import { useNearby } from '../context/NearbyContext';
import { usePrefs } from '../context/PrefsContext';
import { navigationRef } from '../navigation/navigationRef';
import { LiveReminder, LiveSlot, LiveWindow, reconcileReminder, reminderPhase, RESTART_MS, WARNING_MS } from '../reminders/liveExpiry';
import { scheduleLiveWarning } from '../reminders/liveNotification';
import { useTheme } from '../theme/ThemeContext';
import { Pressable } from './Pressable';
import { useTopInset } from './Screen';

// MainTabs is keyed by the signed-in member. Wait for a confirmed status before
// deciding whether a cached session expired or was stopped on another phone.
function useReminder(slot: LiveSlot, active: LiveWindow | null, owner: string | null,
  confirmed: boolean, paused: boolean, offset: number) {
  const name = slot === 'event' ? 'live-event' : 'live-anywhere';
  const [saved, setSaved] = useState<LiveReminder | null>();
  const [, setTick] = useState(0);
  const lastWrite = useRef<LiveReminder | null>(null);
  const ready = !!owner && confirmed && saved !== undefined;
  const now = Date.now() + offset;
  const item = ready && !paused ? reconcileReminder(saved ?? null, active, now) : null;
  const deadline = item && !item.choice && item.until > now ? item.until : undefined;
  const reusable = !!item?.want && (!item.eventId || (item.eventEnd ?? 0) > item.until);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  useEffect(() => {
    let mounted = true;
    void readCachedValue<LiveReminder | null>(name).then(value => {
      if (mounted && getMemberId() === owner) {
        lastWrite.current = value ?? null;
        setSaved(value ?? null);
      }
    });
    return () => { mounted = false; scheduleLiveWarning(slot); };
  }, [name, owner, slot]);

  useEffect(() => {
    if (!ready || !owner) return;
    if (item !== saved) setSaved(item);
    if (lastWrite.current !== item) {
      lastWrite.current = item;
      void saveLiveReminder(owner, name, item);
    }
  }, [ready, owner, name, item, saved]);

  useEffect(() => {
    if (ready) void scheduleLiveWarning(slot, deadline && deadline - offsetRef.current, reusable);
  }, [ready, slot, deadline, reusable]);

  useEffect(() => {
    if (!item) return;
    const update = () => setTick(t => t + 1);
    const next = [item.until - WARNING_MS, item.until, item.until + RESTART_MS, item.eventEnd ?? Infinity]
      .filter(t => t > now).sort((a, b) => a - b)[0];
    const timer = Number.isFinite(next) ? setTimeout(update, Math.max(1, next - Date.now() - offset)) : undefined;
    const listener = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { if (timer !== undefined) clearTimeout(timer); listener.remove(); };
  }, [item, offset, now]);

  const phase = reminderPhase(item, now);
  if (!item || !phase || (phase === 'restart' && active)) return null;
  return { item, phase, choose: (choice: 'keep' | 'dismiss') => setSaved({ ...item, choice }) };
}

export function LiveExpiryBanner() {
  const { memberId } = useAuth();
  const { colors } = useTheme();
  const top = useTopInset();
  const { getEvent } = useEvents();
  const { prefs: { privacy } } = usePrefs();
  const { setMode, nearbyDeadline } = useNearby();
  const { eventWindow, generalWindow, clockOffset, visibilityConfirmed, intentText,
    setEventWant, setIntentText, setActiveEvent, clearEnded } = useLive();
  // Anywhere and Nearby share one control. Only use Bluetooth's local timer
  // when there is no server share, so one tap never creates two reminders.
  const anywhere = generalWindow ?? (nearbyDeadline ? {
    id: 'nearby-' + nearbyDeadline, until: nearbyDeadline, want: intentText,
  } : null);
  const eventNotice = useReminder('event', eventWindow, memberId, visibilityConfirmed, privacy.paused, clockOffset);
  const generalNotice = useReminder('anywhere', anywhere, memberId, visibilityConfirmed, privacy.paused,
    generalWindow || !nearbyDeadline ? clockOffset : 0);
  const room = eventNotice?.item.eventId ? getEvent(eventNotice.item.eventId) : undefined;
  const roomOpen = room && isRegistered(room) && Date.parse(room.ends_at) > Math.max(eventNotice?.item.until ?? 0, Date.now() + clockOffset);
  const eventOption = eventNotice?.phase === 'restart' && !roomOpen ? null : eventNotice;
  const generalOption = generalNotice?.phase === 'restart' && eventWindow ? null : generalNotice;
  const notice = generalOption?.phase === 'warning' && eventOption?.phase !== 'warning'
    ? generalOption : eventOption ?? generalOption;
  if (!notice) return null;
  const { item, phase, choose } = notice;
  const restart = phase === 'restart';
  const canReuse = !!item.want && (!item.eventId || roomOpen);
  const label = item.eventId ? 'Event Live' : 'Go Live';
  const localOffset = item.id.startsWith('nearby-') ? 0 : clockOffset;
  const end = new Date(item.until - localOffset);
  const time = end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  function reviewSameIntent() {
    if (!memberId || getMemberId() !== memberId || !item.want || !canReuse) return;
    if (!restart) {
      choose('keep');
      return;
    }
    if (!navigationRef.isReady() || !visibilityConfirmed || privacy.paused) return;
    if (reminderPhase(item, Date.now() + localOffset) !== 'restart') return;
    if (item.eventId) {
      if (!room || room.event_id !== item.eventId || Date.parse(room.ends_at) <= Date.now() + clockOffset) return;
      clearEnded();
      setActiveEvent({ eventId: room.event_id, name: room.name, endsAt: room.ends_at });
      setEventWant(room.event_id, item.want);
      setMode('event');
    } else {
      setIntentText(item.want);
      setMode('anywhere');
    }
    choose('dismiss');
    // Always use the usual duration, eligibility, consent and hold-to-start flow.
    navigationRef.navigate('GoLiveTab', { screen: 'GoLive', initial: false });
  }

  return (
    <View style={[styles.card, { top: top + 8, backgroundColor: colors.charcoal }]} accessibilityLiveRegion="polite">
      <Text style={[styles.title, { color: colors.onCharcoal }]}>{label}{restart ? ' ended' : ' ends at ' + time}</Text>
      {canReuse && <Text style={{ color: colors.onCharcoal }}>
        {restart ? 'Review the same intent and choose a new duration.' : 'Keep this intent for another session? You’ll confirm before sharing again.'}
      </Text>}
      <View style={styles.actions}>
        <Pressable track="live_reminder_dismiss" accessibilityRole="button" onPress={() => choose('dismiss')} style={styles.button}>
          <Text style={{ color: colors.onCharcoal }}>Dismiss</Text>
        </Pressable>
        {canReuse && <Pressable track={restart ? 'live_restart_review' : 'live_keep_intent'} accessibilityRole="button"
          onPress={reviewSameIntent} style={[styles.button, { backgroundColor: colors.onCharcoal }]}>
          <Text style={{ color: colors.charcoal, fontWeight: '600' }}>{restart ? 'Go live again' : 'Keep intent'}</Text>
        </Pressable>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { position: 'absolute', left: 16, right: 16, padding: 16, gap: 8, borderRadius: 18, elevation: 8, zIndex: 10 },
  title: { fontSize: 17, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  button: { paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', borderRadius: 22 },
});
