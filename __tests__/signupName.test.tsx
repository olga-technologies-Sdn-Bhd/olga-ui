import React from 'react';
import Renderer from 'react-test-renderer';
import { socialLogin } from '../src/auth/interactive';
import { SignUpScreen } from '../src/screens/auth/SignUpScreen';

jest.mock('react-native', () => ({
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  Keyboard: { dismiss: jest.fn() }, Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: object) => styles },
  Text: 'Text', TextInput: 'TextInput', View: 'View',
}));
jest.mock('lucide-react-native', () => ({ UserRound: 'UserRound' }));
jest.mock('../src/api/client', () => ({}));
jest.mock('../src/api/core', () => ({}));
jest.mock('../src/api/warmup', () => ({ warmUpApis: jest.fn() }));
jest.mock('../src/auth/nativeAuthClient', () => ({}));
jest.mock('../src/auth/phone', () => ({}));
jest.mock('../src/auth/useEntraLogin', () => ({}));
jest.mock('../src/bluetooth/specs/NativeOlgaSignIn', () => null);
jest.mock('../src/auth/interactive', () => ({ ...jest.requireActual('../src/auth/interactive'), socialLogin: jest.fn() }));
jest.mock('../src/config/env', () => ({}));
jest.mock('../src/errors/openLink', () => ({}));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/theme/typography', () => ({ fonts: {} }));
jest.mock('../src/components/Button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('../src/components/OlgaMark', () => ({ OlgaMark: 'OlgaMark' }));
jest.mock('../src/components/OtpEntry', () => ({}));
jest.mock('../src/components/Screen', () => ({ Screen: 'Screen' }));
jest.mock('../src/components/SocialSignInButton', () => ({ SocialSignInButton: 'SocialSignInButton' }));
const mockCompleteLogin = jest.fn();
jest.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ completeLogin: mockCompleteLogin, clearNotice: jest.fn() }),
}));

it.each([
  { provider: 'google', name: ' Ada Lovelace ', edit: false, expected: 'Ada Lovelace' },
  { provider: 'apple', name: 'Ada Lovelace', edit: true, expected: 'Ada' },
  { provider: 'apple', name: '  ', edit: false, expected: 'Ada' },
])('handles $provider signup with name "$name" and edit=$edit', async ({ provider, name, edit, expected }) => {
  mockCompleteLogin.mockClear();
  const verified = { ticket: 'ticket', provider: provider.toUpperCase(), name, existing: false };
  (socialLogin as jest.Mock).mockResolvedValueOnce(verified);
  let screen!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { screen = Renderer.create(<SignUpScreen />); });
  const press = (props: object) => Renderer.act(async () => { await screen.root.findByProps(props).props.onPress(); });
  await press({ label: 'Get started' });
  await press({ provider });
  const input = { accessibilityLabel: 'Full name' };
  if (name.trim()) {
    expect(screen.root.findAllByProps(input)).toHaveLength(0);
    expect(screen.root.findByProps({ children: name.trim() })).toBeDefined();
    if (edit) await press({ label: 'Edit name' });
  }
  if (edit || !name.trim()) {
    const field = screen.root.findByProps(input);
    expect(field.props.value).toBe(name.trim());
    await Renderer.act(async () => { field.props.onChangeText(' '); });
    expect(screen.root.findByProps({ label: 'Create my account' }).props.disabled).toBe(true);
    await Renderer.act(async () => { field.props.onChangeText(' Ada '); });
  }
  expect(screen.root.findAllByProps({ accessibilityRole: 'link' }).map(link => link.props.children))
    .toEqual(['Terms of use', 'Privacy notice']);
  expect(mockCompleteLogin).not.toHaveBeenCalled();
  await press({ label: 'Create my account' });
  expect(mockCompleteLogin).toHaveBeenCalledWith(verified, expected);
  await Renderer.act(async () => { screen.unmount(); });
});
