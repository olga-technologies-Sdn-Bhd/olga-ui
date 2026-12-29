import notifee, { TriggerType } from '@notifee/react-native';
import type { SciContact } from '../src/api/types';
import { navigationRef } from '../src/navigation/navigationRef';
import { openPush } from '../src/push/openPush';
import { setStepReminder, setStepReminderOwner } from '../src/reminders/stepReminder';

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    getTriggerNotificationIds: jest.fn(async () => []),
    getDisplayedNotifications: jest.fn(async () => []),
    requestPermission: jest.fn(async () => ({})),
    getNotificationSettings: jest.fn(async () => ({ android: { alarm: 1 } })),
    createTriggerNotification: jest.fn(async () => 'id'),
    cancelNotification: jest.fn(async () => undefined),
  },
  AlarmType: { SET_ALARM_CLOCK: 1, SET_AND_ALLOW_WHILE_IDLE: 2 },
  AndroidImportance: { DEFAULT: 3 }, AndroidNotificationSetting: { DISABLED: 0 },
  TriggerType: { TIMESTAMP: 0 },
}));
jest.mock('../src/navigation/navigationRef', () => ({
  navigationRef: { isReady: () => true, navigate: jest.fn() },
}));

const due = new Date(Date.now() + 86400000).toISOString();
const tap = { type: 'step_reminder', reminder_owner: 'A', reminder_link: 'link' };
const contact = { link_id: 'link', label: 'Sam' } as SciContact;
const notes = { link: { step: 'Private next step', due, who: { contact } } };

beforeEach(async () => {
  await setStepReminderOwner(null);
  jest.clearAllMocks();
});

it('clears pending, displayed and legacy step reminders on logout without cancelling unrelated alerts', async () => {
  await setStepReminderOwner('A');
  jest.mocked(notifee.getTriggerNotificationIds).mockResolvedValueOnce(['step:v2:A:link', 'step:legacy', 'live-expiry-anywhere']);
  const trigger = { type: TriggerType.TIMESTAMP, timestamp: Date.now() } as const;
  jest.mocked(notifee.getDisplayedNotifications).mockResolvedValueOnce([
    { id: 'step:shown', notification: {}, trigger }, { id: 'chat', notification: {}, trigger },
  ]);
  await setStepReminderOwner(null);
  expect(notifee.cancelNotification).toHaveBeenCalledTimes(3);
  for (const id of ['step:v2:A:link', 'step:legacy', 'step:shown']) {
    expect(notifee.cancelNotification).toHaveBeenCalledWith(id);
  }
});

it('keeps only the returning owner’s reminders and restores without a permission prompt or private preview', async () => {
  jest.mocked(notifee.getTriggerNotificationIds).mockResolvedValueOnce(['step:v2:B:old', 'step:v2:A:link']);
  await setStepReminderOwner('A');
  expect(notifee.cancelNotification).toHaveBeenCalledTimes(1);
  expect(notifee.cancelNotification).toHaveBeenCalledWith('step:v2:B:old');
  await setStepReminder('A', 'link', due, true);
  expect(notifee.requestPermission).not.toHaveBeenCalled();
  expect(notifee.createTriggerNotification).toHaveBeenCalledWith(expect.objectContaining({
    id: 'step:v2:A:link', title: 'Ol-ga reminder', body: 'You have a next step due.', data: tap,
  }), expect.anything());
});

it('discards an in-flight schedule when the member logs out or switches accounts', async () => {
  await setStepReminderOwner('A');
  const scheduling = setStepReminder('A', 'link', due);
  await setStepReminderOwner('B');
  await scheduling;
  await setStepReminder('A', 'link', due);
  expect(notifee.createTriggerNotification).not.toHaveBeenCalled();
});

it('opens only the current owner’s saved step and ignores stale or unowned notifications', async () => {
  await setStepReminderOwner('B');
  expect(openPush(tap, 'B', notes)).toBe(true);
  expect(openPush(tap, 'A', notes)).toBe(true);
  await setStepReminderOwner('A');
  expect(openPush({ type: 'step_reminder' }, 'A', notes)).toBe(true);
  expect(openPush(tap, 'A')).toBe(false);
  expect(openPush(tap, 'A', {})).toBe(true);
  expect(openPush(tap, 'A', { link: { ...notes.link, stepDone: true } })).toBe(true);
  expect(navigationRef.navigate).not.toHaveBeenCalled();
  expect(openPush(tap, 'A', notes)).toBe(true);
  expect(navigationRef.navigate).toHaveBeenCalledWith('HomeTab', {
    screen: 'SciPerson', params: { contact, fromReminder: true }, initial: false,
  });
});
