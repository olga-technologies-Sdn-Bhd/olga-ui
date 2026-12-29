import notifee, { AlarmType, AndroidImportance, AndroidNotificationSetting, TriggerType } from '@notifee/react-native';
import { Platform } from 'react-native';

// A next step's due date, as a notification set on this phone: the notes and
// steps never leave the phone, so the server can't send it.

const prefix = (owner: string) => 'step:v2:' + encodeURIComponent(owner) + ':';
const idFor = (owner: string, linkId: string) => prefix(owner) + linkId;
let session: { owner: string | null } | undefined;
let queue = Promise.resolve();
const requests = new Map<string, symbol>();

// Native writes finish in order, even when logout happens during scheduling.
function enqueue(work: () => Promise<void>) {
  queue = queue.then(work).catch(() => undefined);
  return queue;
}

export function isStepReminderOwner(owner: string | null | undefined) {
  return !!owner && session?.owner === owner;
}

export function setStepReminderOwner(owner: string | null) {
  if (session?.owner === owner) return queue;
  session = { owner };
  requests.clear();
  return enqueue(async () => {
    // Include legacy unowned reminders, but leave Go Live and chat alone.
    const [pending, visible] = await Promise.all([
      notifee.getTriggerNotificationIds().catch(() => []),
      notifee.getDisplayedNotifications().catch(() => []),
    ]);
    const ids = new Set([...pending, ...visible.map(n => n.id ?? n.notification.id)]);
    await Promise.all([...ids].map(async id => {
      if (id?.startsWith('step:') && (!owner || !id.startsWith(prefix(owner)))) {
        await notifee.cancelNotification(id).catch(() => undefined);
      }
    }));
  });
}

// Android 12+: alarms on the minute need "Alarms & reminders" (asked for on
// Android 14+). Without it the reminder can come a few minutes late.
export async function exactRemindersAllowed() {
  if (Platform.OS !== 'android') return true;
  try {
    const settings = await notifee.getNotificationSettings();
    return settings.android.alarm !== AndroidNotificationSetting.DISABLED;
  } catch {
    return true;
  }
}

export const allowExactReminders = () => notifee.openAlarmPermissionSettings().catch(() => undefined);

export async function setStepReminder(owner: string | null, linkId: string, due: string, restoring = false) {
  const at = new Date(due).getTime();
  if (!owner || !isStepReminderOwner(owner) || !(at > Date.now())) return;
  const started = session;
  const id = idFor(owner, linkId);
  const request = Symbol();
  requests.set(id, request);
  try {
    // Never prompt for permission during sign-in or block logout on a dialog.
    if (!restoring) await notifee.requestPermission();
    const exact = await exactRemindersAllowed();
    await enqueue(async () => {
      if (started !== session || requests.get(id) !== request || at <= Date.now()) return;
      await notifee.createTriggerNotification(
        {
          id,
          title: 'Ol-ga reminder',
          body: 'You have a next step due.',
          // The contact and note stay in the owner's local preferences.
          data: { type: 'step_reminder', reminder_owner: owner, reminder_link: linkId },
          ios: { sound: 'olga_reminder.caf' },
          android: {
            channelId: 'reminders',
            smallIcon: 'ic_notification',
            importance: AndroidImportance.DEFAULT,
            pressAction: { id: 'default' },
          },
        },
        {
          type: TriggerType.TIMESTAMP,
          timestamp: at,
          alarmManager: { type: exact ? AlarmType.SET_ALARM_CLOCK : AlarmType.SET_AND_ALLOW_WHILE_IDLE },
        },
      );
    });
  } catch {
    // The saved due date remains available even when notifications are denied.
  } finally {
    if (requests.get(id) === request) requests.delete(id);
  }
}

export async function clearStepReminder(owner: string | null, linkId: string) {
  if (!owner || !isStepReminderOwner(owner)) return;
  const id = idFor(owner, linkId);
  requests.delete(id);
  await enqueue(() => notifee.cancelNotification(id));
}
