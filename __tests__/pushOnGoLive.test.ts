jest.mock('lucide-react-native', () => ({ Bell: 'bell' }));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => true),
}));
jest.mock('../src/config/env', () => ({ keychainService: (name: string) => name }));
jest.mock('../src/components/DialogHost', () => ({ showDialog: jest.fn() }));
jest.mock('../src/push/push', () => ({
  pushUndecided: jest.fn(async () => true),
  pushRegistration: jest.fn(async () => ({ push_provider: 'APNS', push_token: 'token' })),
}));
jest.mock('../src/auth/apiSession', () => ({
  getApiSessionMemberId: jest.fn(() => 'member'),
  apiSessionRevision: jest.fn(() => 1),
}));
jest.mock('../src/chat/device', () => ({ registerDevice: jest.fn() }));

function setup(accept: boolean) {
  jest.resetModules();
  const { showDialog } = jest.requireMock('../src/components/DialogHost');
  showDialog.mockImplementation((_title: string, _message: string, buttons: { onPress: () => void }[]) =>
    buttons[accept ? 1 : 0].onPress());
  return {
    ...jest.requireActual<typeof import('../src/push/askPush')>('../src/push/askPush'),
    showDialog,
    push: jest.requireMock('../src/push/push'),
    device: jest.requireMock('../src/chat/device'),
    session: jest.requireMock('../src/auth/apiSession'),
    keychain: jest.requireMock('react-native-keychain'),
  };
}

it('explains once and registers one token even when two shares start together', async () => {
  const { pushOnGoLive, showDialog, push, device } = setup(true);
  await Promise.all([pushOnGoLive('member'), pushOnGoLive('member')]);
  expect(showDialog).toHaveBeenCalledTimes(1);
  expect(push.pushRegistration).toHaveBeenCalledWith(true);
  expect(device.registerDevice).toHaveBeenCalledTimes(1);
  expect(device.registerDevice).toHaveBeenCalledWith({ push_provider: 'APNS', push_token: 'token' });
});

it('respects Not now and leaves the system permission untouched', async () => {
  const { pushOnGoLive, showDialog, push, keychain } = setup(false);
  await pushOnGoLive('member');
  await pushOnGoLive('member');
  expect(showDialog).toHaveBeenCalledTimes(1);
  expect(keychain.setGenericPassword).toHaveBeenCalledTimes(1);
  expect(push.pushRegistration).not.toHaveBeenCalled();
});

it('skips previously explained or decided permissions and stale sessions', async () => {
  const { pushOnGoLive, showDialog, keychain, push } = setup(true);
  await pushOnGoLive('other');
  keychain.getGenericPassword.mockResolvedValueOnce({ password: 'asked' });
  await pushOnGoLive('member');
  push.pushUndecided.mockResolvedValueOnce(false);
  await pushOnGoLive('member');
  expect(showDialog).not.toHaveBeenCalled();
});

it('does not send a token after the session has changed', async () => {
  const { pushOnGoLive, session, push, device } = setup(true);
  push.pushRegistration.mockImplementation(async () => {
    session.apiSessionRevision.mockReturnValue(2);
    return { push_provider: 'FCM', push_token: 'token' };
  });
  await pushOnGoLive('member');
  expect(device.registerDevice).not.toHaveBeenCalled();
});
