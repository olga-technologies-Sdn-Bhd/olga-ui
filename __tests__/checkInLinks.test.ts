import { AppState, Linking } from 'react-native';
import * as Keychain from 'react-native-keychain';
import NativeHandoff from '../src/bluetooth/specs/NativeOlgaDeferredCheckIn';
import { CheckInCode } from '../src/events/checkInCode';
import { flushCheckInLinks, setCheckInOpener, startCheckInLinks } from '../src/navigation/checkInLinks';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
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

it('preserves the install ticket until sign-in, then opens the original event once', async () => {
  const ticket = 'a'.repeat(64);
  const initialUrl = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  const links = jest.spyOn(Linking, 'addEventListener').mockReturnValue(
    { remove: jest.fn() } as ReturnType<typeof Linking.addEventListener>,
  );
  const appState = jest.spyOn(AppState, 'addEventListener').mockReturnValue(
    { remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>,
  );
  const originalFetch = global.fetch;
  const resolveTicket = jest.fn(async () => ({
    ok: true, status: 200, json: async () => ({ event_id: 'evt_original' }),
  } as Response));
  global.fetch = resolveTicket;

  try {
    await startCheckInLinks();
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      expect.any(String), expect.stringContaining(ticket), expect.any(Object),
    );
    expect(NativeHandoff?.complete).toHaveBeenCalledTimes(1);
    expect(resolveTicket).not.toHaveBeenCalled();

    let opened!: (code: CheckInCode) => void;
    const accepted = new Promise<CheckInCode>((resolve) => { opened = resolve; });
    const open = jest.fn((code: CheckInCode) => {
      opened(code);
      return true;
    });
    setCheckInOpener(open);
    expect(await accepted).toEqual({ eventId: 'evt_original', token: 'deferred:' + ticket });
    flushCheckInLinks();
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    setCheckInOpener(null);
    initialUrl.mockRestore();
    links.mockRestore();
    appState.mockRestore();
    global.fetch = originalFetch;
  }
});
