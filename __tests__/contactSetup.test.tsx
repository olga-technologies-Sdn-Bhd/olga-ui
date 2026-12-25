import React from 'react';
import Renderer from 'react-test-renderer';
import { removeSetup } from '../src/auth/setupProgress';
import { setPhoneContacts } from '../src/sci/connectedContacts';
import { rememberPhone } from '../src/sci/contactSources';
import { askForContactsAccess, readDeviceContacts } from '../src/sci/deviceContacts';
import { ContactSetup } from '../src/screens/onboarding/ContactSetup';

// Exercise the real setup actions without mounting the native scroll and text views.
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: object) => styles },
  ScrollView: 'ScrollView',
  Text: 'Text',
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('lucide-react-native', () => ({ UserPlus: 'UserPlus' }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/components/Button', () => ({ Button: 'Button' }));
jest.mock('../src/components/DialogHost', () => ({ showDialog: jest.fn() }));
jest.mock('../src/auth/apiSession', () => ({ apiSessionRevision: () => 1, getApiSessionMemberId: () => 'member' }));
jest.mock('../src/auth/setupProgress', () => ({ removeSetup: jest.fn(async () => {}) }));
jest.mock('../src/sci/deviceContacts', () => ({ askForContactsAccess: jest.fn(), readDeviceContacts: jest.fn() }));
jest.mock('../src/sci/connectedContacts', () => ({ setPhoneContacts: jest.fn() }));
jest.mock('../src/sci/contactSources', () => ({ rememberPhone: jest.fn() }));

beforeEach(() => { jest.clearAllMocks(); });

async function choose(label: string) {
  const done = jest.fn();
  let screen!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { screen = Renderer.create(<ContactSetup memberId="member" onDone={done} />); });
  expect(askForContactsAccess).not.toHaveBeenCalled();
  await Renderer.act(async () => { await screen.root.findByProps({ label }).props.onPress(); });
  expect(removeSetup).toHaveBeenCalledWith('member');
  expect(done).toHaveBeenCalledWith('member');
  await Renderer.act(async () => { screen.unmount(); });
}

it('skips without requesting permission or reading contacts', async () => {
  await choose('Skip for now');
  expect(askForContactsAccess).not.toHaveBeenCalled();
  expect(readDeviceContacts).not.toHaveBeenCalled();
  expect(rememberPhone).not.toHaveBeenCalled();
});

it('continues after permission denial', async () => {
  (askForContactsAccess as jest.Mock).mockResolvedValueOnce(false);
  await choose('Import contacts');
  expect(askForContactsAccess).toHaveBeenCalledTimes(1);
  expect(readDeviceContacts).not.toHaveBeenCalled();
  expect(rememberPhone).not.toHaveBeenCalled();
});

it('continues after a failed read without connecting the source', async () => {
  (askForContactsAccess as jest.Mock).mockResolvedValueOnce(true);
  (readDeviceContacts as jest.Mock).mockRejectedValueOnce(new Error('Unavailable'));
  await choose('Import contacts');
  expect(rememberPhone).not.toHaveBeenCalled();
  expect(setPhoneContacts).not.toHaveBeenCalled();
});

it('keeps the address book in memory and remembers the member choice', async () => {
  (askForContactsAccess as jest.Mock).mockResolvedValueOnce(true);
  (readDeviceContacts as jest.Mock).mockResolvedValueOnce([{ recordID: 'one' }]);
  await choose('Import contacts');
  expect(setPhoneContacts).toHaveBeenCalledWith([{ recordID: 'one' }]);
  expect(rememberPhone).toHaveBeenCalledWith('member');
});
