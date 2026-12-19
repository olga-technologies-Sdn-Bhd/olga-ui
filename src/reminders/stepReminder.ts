import notifee, { AlarmType, AndroidImportance, AndroidNotificationSetting, TriggerType } from '@notifee/react-native';
import { Platform } from 'react-native';
import type { SciContact } from '../api/types';

// A next step's due date, as a notification set on this phone: the notes and
// steps never leave the phone, so the server can't send it.

const idFor = (linkId: string) => `step:${linkId}`;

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

export async function setStepReminder(contact: SciContact, step: string, due: string, role?: string) {
  const at = new Date(due).getTime();
  if (!step) return clearStepReminder(contact.link_id);
  // Past: leave it. The phone may still be holding it back (battery saving);
  // cancelling here would lose a reminder that hasn't arrived yet.
  if (!(at > Date.now())) return;
  try {
    await notifee.requestPermission();
    await notifee.createTriggerNotification(
      {
        id: idFor(contact.link_id),
        title: `Next step with ${contact.label}`,
        body: step,
        // Opens the person's page (see openPush).
        data: { type: 'step_reminder', contact: JSON.stringify(contact), ...(role ? { role } : {}) },
        // Ol-ga's reminder sound (res/raw/olga_reminder, OlgaMobile/olga_reminder.caf).
        ios: { sound: 'olga_reminder.caf' },
        android: {
          channelId: 'reminders',
          smallIcon: 'ic_notification',
          importance: AndroidImportance.DEFAULT,
          pressAction: { id: 'default' },
        },
      },
      // On the minute when allowed: an alarm-clock alarm, which phone makers'
      // battery savers don't move (OnePlus moved plain exact alarms minutes
      // early or late). Shows the alarm icon until it goes off. Otherwise
      // within a few minutes. Both go off while the phone is idle.
      {
        type: TriggerType.TIMESTAMP,
        timestamp: at,
        alarmManager: {
          type: (await exactRemindersAllowed()) ? AlarmType.SET_ALARM_CLOCK : AlarmType.SET_AND_ALLOW_WHILE_IDLE,
        },
      },
    );
  } catch {
    // No reminder; the due date still shows on the page.
  }
}

export async function clearStepReminder(linkId: string) {
  try {
    await notifee.cancelTriggerNotification(idFor(linkId));
  } catch {
    // Nothing set.
  }
}
