import notifee from '@notifee/react-native';
import { navigationRef } from '../src/navigation/navigationRef';
import { openPush } from '../src/push/openPush';
import { scheduleLiveWarning } from '../src/reminders/liveNotification';

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: { cancelNotification: jest.fn(), createChannel: jest.fn(), createTriggerNotification: jest.fn() },
  AlarmType: { SET_ALARM_CLOCK: 1, SET_AND_ALLOW_WHILE_IDLE: 2 },
  AndroidImportance: { DEFAULT: 3 },
  TriggerType: { TIMESTAMP: 0 },
}));
jest.mock('../src/reminders/stepReminder', () => ({ exactRemindersAllowed: async () => false }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { isReady: () => true, navigate: jest.fn() } }));

beforeEach(() => { jest.clearAllMocks(); });

test('schedules once five minutes early with no intent or account data', async () => {
  const deadline = Date.now() + 60 * 60_000;
  await scheduleLiveWarning('event', deadline, true);
  expect(notifee.createTriggerNotification).toHaveBeenCalledTimes(1);
  expect(notifee.createTriggerNotification).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'live-expiry-event', data: { type: 'live_expiry' } }),
    expect.objectContaining({ timestamp: deadline - 300_000 }),
  );
});

test('early stop cancels a pending warning and a short session does not schedule a past alarm', async () => {
  const first = scheduleLiveWarning('anywhere', Date.now() + 600_000);
  const stop = scheduleLiveWarning('anywhere');
  await Promise.all([first, stop]);
  expect(notifee.cancelNotification).toHaveBeenLastCalledWith('live-expiry-anywhere');
  await scheduleLiveWarning('event', Date.now() + 300_000);
  expect(notifee.createTriggerNotification).toHaveBeenCalledTimes(1);
});

test('an expiry tap opens review without any resume token or start action', () => {
  expect(openPush({ type: 'live_expiry' })).toBe(true);
  expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
  expect(navigationRef.navigate).toHaveBeenCalledWith('GoLiveTab', { screen: 'GoLive', initial: false });
});
