import notifee, { AlarmType, AndroidImportance, TriggerType } from '@notifee/react-native';
import { Platform } from 'react-native';
import { exactRemindersAllowed } from './stepReminder';
import { LiveSlot, WARNING_MS } from './liveExpiry';

// Serialize cancellation and replacement so a slow native call can't revive a stopped session.
const tasks: Partial<Record<LiveSlot, Promise<void>>> = {};
export function scheduleLiveWarning(slot: LiveSlot, deadline?: number, reusable = false) {
  const id = 'live-expiry-' + slot;
  tasks[slot] = (tasks[slot] ?? Promise.resolve()).then(async () => {
    await notifee.cancelNotification(id);
    if (!deadline || deadline - WARNING_MS <= Date.now()) return;
    const channelId = 'live-expiry';
    if (Platform.OS === 'android') {
      await notifee.createChannel({ id: channelId, name: 'Go Live reminders', importance: AndroidImportance.DEFAULT });
    }
    const exact = await exactRemindersAllowed();
    const timestamp = deadline - WARNING_MS;
    if (timestamp <= Date.now()) return;
    const time = new Date(deadline).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    await notifee.createTriggerNotification({
      id,
      title: slot === 'event' ? 'Event Live ends soon' : 'Go Live ends soon',
      body: 'Your session ends at ' + time + (reusable ? '. Tap to keep your intent for another session.' : '. Tap to review Go Live.'),
      // Never put a member, session ID, or private intent on the lock screen.
      data: { type: 'live_expiry' },
      ios: { foregroundPresentationOptions: { banner: false, list: false, sound: false, badge: false } },
      android: { channelId, smallIcon: 'ic_notification', pressAction: { id: 'default' }, timeoutAfter: WARNING_MS },
    }, {
      type: TriggerType.TIMESTAMP, timestamp,
      alarmManager: { type: exact ? AlarmType.SET_ALARM_CLOCK : AlarmType.SET_AND_ALLOW_WHILE_IDLE },
    });
  }).catch(() => {
    // The in-app countdown stays available if notifications or alarms are blocked.
  });
  return tasks[slot];
}
