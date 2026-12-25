import type { CheckInCode } from '../src/events/checkInCode';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
}));

jest.mock('../src/bluetooth/specs/NativeOlgaDeferredCheckIn', () => ({
  __esModule: true,
  default: {
    recover: jest.fn(async () => 'a'.repeat(64)),
    complete: jest.fn(async () => {}),
  },
}));

let platform: typeof import('react-native');
let keychain: typeof import('react-native-keychain');
let nativeHandoff: typeof import('../src/bluetooth/specs/NativeOlgaDeferredCheckIn').default;
let checkIn: typeof import('../src/navigation/checkInLinks');
const code = { eventId: 'evt_original', token: 'a'.repeat(32) };
const link = `olga://check-in?event_id=${code.eventId}&token=${code.token}`;

beforeEach(() => {
  jest.resetModules();
  platform = require('react-native');
  keychain = require('react-native-keychain');
  nativeHandoff = require('../src/bluetooth/specs/NativeOlgaDeferredCheckIn').default;
  jest.spyOn(platform.Linking, 'getInitialURL').mockResolvedValue(null);
  jest.spyOn(platform.Linking, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.spyOn(platform.AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  checkIn = require('../src/navigation/checkInLinks');
});

afterEach(() => {
  checkIn.setCheckInOpener(null);
  jest.restoreAllMocks();
});

it('does not start browser recovery on launch, sign-in, or foregrounding', async () => {
  await checkIn.startCheckInLinks();
  const open = jest.fn(() => true);
  checkIn.setCheckInOpener(open);
  const onState = jest.mocked(platform.AppState.addEventListener).mock.calls[0][1];
  onState('active');
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
  expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it.each(['custom scheme', 'https'])('preserves an explicit %s launch link through sign-in and opens it once', async (kind) => {
  const { checkInLinkBase } = require('../src/events/checkInCode');
  const initialLink = kind === 'https' ? `${checkInLinkBase}/c/${code.eventId}#${code.token}` : link;
  jest.mocked(platform.Linking.getInitialURL).mockResolvedValue(initialLink);
  await checkIn.startCheckInLinks();
  expect(keychain.setGenericPassword).toHaveBeenCalledWith(
    expect.any(String), expect.stringContaining(code.eventId), expect.any(Object),
  );
  const open = jest.fn(() => true);
  checkIn.setCheckInOpener(open);
  checkIn.flushCheckInLinks();
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(code);
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});

it('ignores unrelated links and handles an explicit link while already running', async () => {
  await checkIn.startCheckInLinks();
  const open = jest.fn(() => true);
  checkIn.setCheckInOpener(open);
  const onLink = jest.mocked(platform.Linking.addEventListener).mock.calls[0][1];
  onLink({ url: 'olga://unrelated' });
  expect(open).not.toHaveBeenCalled();
  onLink({ url: link });
  checkIn.flushCheckInLinks();
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(code);
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});

it('restores a previously saved check-in without browser recovery', async () => {
  jest.mocked(keychain.getGenericPassword).mockResolvedValue({
    storage: keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
    username: 'pending', password: JSON.stringify({ code, expiresAt: Date.now() + 60000 }),
    service: 'pending',
  });
  await checkIn.startCheckInLinks();
  const open = jest.fn((value: CheckInCode) => Boolean(value));
  checkIn.setCheckInOpener(open);
  expect(open).toHaveBeenCalledWith(code);
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});

it('continues startup when secure storage is unavailable', async () => {
  jest.mocked(keychain.getGenericPassword).mockRejectedValue(new Error('Storage unavailable'));
  await expect(checkIn.startCheckInLinks()).resolves.toBeUndefined();
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});

it('discards expired saved links without opening check-in or browser recovery', async () => {
  jest.mocked(keychain.getGenericPassword).mockResolvedValue({
    storage: keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
    username: 'pending', service: 'pending',
    password: JSON.stringify({ code, expiresAt: Date.now() - 60000 }),
  });
  const open = jest.fn(() => true);
  checkIn.setCheckInOpener(open);
  await checkIn.startCheckInLinks();
  expect(keychain.resetGenericPassword).toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});

it('keeps a newer incoming link when the initial URL arrives later', async () => {
  let finishInitial!: (url: string | null) => void;
  jest.mocked(platform.Linking.getInitialURL).mockReturnValue(
    new Promise((resolve) => { finishInitial = resolve; }),
  );
  const started = checkIn.startCheckInLinks();
  const onLink = jest.mocked(platform.Linking.addEventListener).mock.calls[0][1];
  onLink({ url: link });
  finishInitial('olga://check-in?event_id=evt_old&token=' + 'b'.repeat(32));
  await started;
  const open = jest.fn(() => true);
  checkIn.setCheckInOpener(open);
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(code);
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});

it('holds a launch link until navigation is ready', async () => {
  jest.mocked(platform.Linking.getInitialURL).mockResolvedValue(link);
  await checkIn.startCheckInLinks();
  const open = jest.fn(() => false);
  checkIn.setCheckInOpener(open);
  expect(open).toHaveBeenCalledWith(code);
  open.mockReturnValue(true);
  checkIn.flushCheckInLinks();
  expect(open).toHaveBeenCalledTimes(2);
  checkIn.flushCheckInLinks();
  expect(open).toHaveBeenCalledTimes(2);
  expect(nativeHandoff?.recover).not.toHaveBeenCalled();
});
