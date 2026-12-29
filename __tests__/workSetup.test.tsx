import React from 'react';
import Renderer from 'react-test-renderer';
import * as Keychain from 'react-native-keychain';
import { loadSetup, requiresSetup } from '../src/auth/setupProgress';
import { WorkSetupScreen } from '../src/screens/onboarding/WorkSetupScreen';

jest.mock('react-native', () => ({
  Animated: {
    View: 'View', Value: class { interpolate() { return 0; } },
    timing: () => ({ start: jest.fn() }),
  },
  AppState: { addEventListener: () => ({ remove: jest.fn() }) },
  Easing: { out: jest.fn() },
  Keyboard: { dismiss: jest.fn() },
  KeyboardAvoidingView: 'KeyboardAvoidingView', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
  getGenericPassword: jest.fn(), setGenericPassword: jest.fn(),
}));
jest.mock('lucide-react-native', () => ({ Check: 'Check' }));
jest.mock('../src/config/env', () => ({ keychainService: (key: string) => key }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/theme/typography', () => ({ fonts: {} }));
jest.mock('../src/utils/haptics', () => ({ haptics: { tick: jest.fn() } }));
jest.mock('../src/components/ChatComposer', () => ({ ChatComposer: 'ChatComposer' }));
jest.mock('../src/components/OlgaMark', () => ({ OlgaMark: 'OlgaMark' }));
jest.mock('../src/components/Pressable', () => ({ Pressable: 'Pressable' }));
jest.mock('../src/components/IntentTextInput', () => ({ IntentTextInput: 'IntentTextInput' }));
jest.mock('../src/screens/onboarding/ContactSetup', () => ({ ContactSetup: 'ContactSetup' }));
jest.mock('../src/api/client', () => ({}));
jest.mock('../src/api/core', () => ({}));
jest.mock('../src/api/nlp', () => ({}));
jest.mock('../src/auth/apiSession', () => ({}));
jest.mock('../src/sci/business', () => ({}));
jest.mock('../src/sci/businessStore', () => ({}));
jest.mock('../src/sci/intents', () => ({}));
jest.mock('../src/sci/intentStore', () => ({}));
jest.mock('../src/sci/pendingScores', () => ({}));
jest.mock('../src/sci/ids', () => ({ newId: () => 'venture' }));

const mockAuth = { memberId: 'member', name: 'Ada', needsOnboarding: true, finishWorkSetup: jest.fn(), logOut: jest.fn() };
jest.mock('../src/context/AuthContext', () => ({ useAuth: () => mockAuth }));

let screen: ReturnType<typeof Renderer.create>;
async function openSetup() {
  await Renderer.act(async () => { screen = Renderer.create(<WorkSetupScreen />); });
}
async function press(track: string) {
  await Renderer.act(async () => { await screen.root.findAllByProps({ track })[0].props.onPress(); });
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockAuth.needsOnboarding = true;
  let password = '';
  (Keychain.getGenericPassword as jest.Mock).mockImplementation(async () => password ? { password } : false);
  (Keychain.setGenericPassword as jest.Mock).mockImplementation(async (_, data) => {
    password = data;
    return true;
  });
  await requiresSetup('member', true);
});
afterEach(async () => { await Renderer.act(async () => { screen.unmount(); }); });

it('saves the current answer before leaving and restores the unsent text when reopened from Home', async () => {
  await openSetup();
  await press('work_setup_chip');
  const company = () => screen.root.findByProps({ inputLabel: 'Company name' });
  await Renderer.act(async () => { company().props.onChangeText('Example'); });
  await press('work_setup_skip');
  expect(mockAuth.logOut).not.toHaveBeenCalled();
  expect(mockAuth.finishWorkSetup).toHaveBeenCalledWith('member');
  expect(await requiresSetup('member')).toBe(false);
  expect(await loadSetup('member')).toMatchObject({ answers: { role: 'Founder or CEO' }, input: 'Example' });

  await Renderer.act(async () => { screen.unmount(); });
  mockAuth.needsOnboarding = false;
  await openSetup();
  expect(company().props.value).toBe('Example');
  await press('work_setup_back');
  expect(mockAuth.finishWorkSetup).toHaveBeenCalledTimes(2);
  expect(await requiresSetup('member')).toBe(false);
});

it('stays on setup if the skip write fails and lets the user retry', async () => {
  await openSetup();
  (Keychain.setGenericPassword as jest.Mock).mockResolvedValueOnce(false);
  await press('work_setup_skip');
  expect(mockAuth.finishWorkSetup).not.toHaveBeenCalled();
  expect(await requiresSetup('member')).toBe(true);
  await press('work_setup_skip');
  expect(mockAuth.finishWorkSetup).toHaveBeenCalledTimes(1);
  expect(await requiresSetup('member')).toBe(false);
});

it('never overwrites an unreadable draft when returning Home', async () => {
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(new Error('Busy')).mockRejectedValueOnce(new Error('Busy'));
  await openSetup();
  await press('setup_read_home');
  expect(mockAuth.finishWorkSetup).toHaveBeenCalledWith('member');
  expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1); // Only the initial signup marker.
  expect(await requiresSetup('member')).toBe(true);
});
