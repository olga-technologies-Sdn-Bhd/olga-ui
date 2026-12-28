import React from 'react';
import Renderer from 'react-test-renderer';
import type { Profile } from '../src/api/types';
import { nativeAuthClient, NativeAuthError } from '../src/auth/nativeAuthClient';
import { useAuth } from '../src/context/AuthContext';
import { ContactVerificationSheet } from '../src/screens/profile/ContactVerificationSheet';

jest.mock('react-native', () => ({
  Text: 'Text', TextInput: 'TextInput', View: 'View', Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: object) => styles },
}));
jest.mock('lucide-react-native', () => ({}));
jest.mock('../src/chat/attachments', () => ({}));
jest.mock('../src/components/Pressable', () => ({ Pressable: 'Pressable' }));
jest.mock('../src/components/BottomSheet', () => ({ BottomSheet: 'BottomSheet' }));
jest.mock('../src/components/Button', () => ({ Button: 'Button' }));
jest.mock('../src/components/SocialSignInButton', () => ({ SocialSignInButton: 'SocialSignInButton' }));
jest.mock('../src/components/OtpEntry', () => ({ OtpEntry: 'OtpEntry', OtpFeedback: class extends Error {} }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../src/analytics/analytics', () => ({}));
jest.mock('../src/errors/deletionReports', () => ({ reportDeletionFailure: jest.fn() }));
jest.mock('../src/api/client', () => ({ ApiError: class extends Error {}, newIdempotencyKey: () => 'key' }));
jest.mock('../src/api/core', () => ({}));
jest.mock('../src/auth/interactive', () => ({ wasCancelled: () => false }));
jest.mock('react-native-keychain', () => ({}));
jest.mock('../src/config/env', () => ({}));
jest.mock('../src/auth/entraConfig', () => ({ entraConfig: {}, entraScopes: [], inAppEmailOtp: true }));
jest.mock('../src/auth/nativeAuthClient', () => ({
  ...jest.requireActual('../src/auth/nativeAuthClient'),
  nativeAuthClient: {
    signInInitiate: jest.fn(), signInChallenge: jest.fn(),
    signUpStart: jest.fn(), signUpChallenge: jest.fn(),
  },
}));
jest.mock('../src/auth/useEntraLogin', () => ({
  ...jest.requireActual('../src/auth/useEntraLogin'),
  completeEmailProof: async () => ({ id_token: 'fresh-token' }),
  checkedContactEmailToken: (_email: string, token: string) => token,
}));

const start = jest.mocked(nativeAuthClient.signInInitiate);
const confirmDeletion = jest.fn();
const profile = { email_verified: true } as Profile;
let sheet: ReturnType<typeof Renderer.create>;
const input = () => sheet.root.findByProps({ accessibilityLabel: 'email address' }).props;
const otp = () => sheet.root.findByProps({ changeLabel: 'Use a different contact' }).props;
const press = (track: string) => Renderer.act(async () => { await sheet.root.findByProps({ track }).props.onPress(); });

async function openSheet(email: string | null) {
  (useAuth as jest.Mock).mockReturnValue({ email });
  start.mockResolvedValue({ continuation_token: 'initial' });
  jest.mocked(nativeAuthClient.signInChallenge).mockResolvedValue({ continuation_token: 'challenge', code_length: 6 });
  await Renderer.act(async () => {
    sheet = Renderer.create(<ContactVerificationSheet profile={profile} provider="EMAIL" onClose={jest.fn()} onConfirmed={confirmDeletion} />);
  });
}

afterEach(async () => {
  await Renderer.act(async () => { sheet.unmount(); });
  jest.clearAllMocks();
});

it.each([
  new NativeAuthError('user_not_found', 'Unknown email'),
  new NativeAuthError('invalid_grant', 'Unknown email', [50034]),
])('never starts signup for an unknown deletion email (%#)', async error => {
  await openSheet(null);
  start.mockRejectedValueOnce(error);
  await Renderer.act(async () => { input().onChangeText('unknown@example.com'); });
  await press('composer_send');
  expect(start).toHaveBeenCalledWith('unknown@example.com');
  expect(nativeAuthClient.signUpStart).not.toHaveBeenCalled();
  expect(nativeAuthClient.signUpChallenge).not.toHaveBeenCalled();
  expect(sheet.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toContain('registered');
  expect(confirmDeletion).not.toHaveBeenCalled();
});

it('does not fall back to signup when resending a deletion code to a saved email', async () => {
  await openSheet('saved@example.com');
  await press('verify_saved_contact');
  start.mockRejectedValueOnce(new NativeAuthError('user_not_found', 'Unknown email'));
  await Renderer.act(async () => { await expect(otp().onResend()).rejects.toThrow('registered'); });
  expect(start).toHaveBeenCalledTimes(2);
  expect(nativeAuthClient.signUpStart).not.toHaveBeenCalled();
  expect(confirmDeletion).not.toHaveBeenCalled();
});

it('keeps the typed address on network failure and only submits after a successful code retry', async () => {
  await openSheet(null);
  start.mockRejectedValueOnce(new NativeAuthError('network_error', 'private provider detail'));
  await Renderer.act(async () => { input().onChangeText('Member@example.com'); });
  await press('composer_send');
  expect(input().value).toBe('Member@example.com');
  expect(sheet.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toContain('connection');
  await press('composer_send');
  expect(start).toHaveBeenLastCalledWith('member@example.com');
  expect(confirmDeletion).not.toHaveBeenCalled();
  await Renderer.act(async () => { await otp().onSubmit('123456'); });
  expect(confirmDeletion).toHaveBeenCalledTimes(1);
  expect(confirmDeletion).toHaveBeenCalledWith({ provider: 'EMAIL', value: 'member@example.com', verification_token: 'fresh-token' });
});

it('allows manual entry after the saved address fails to start verification', async () => {
  await openSheet('saved@example.com');
  jest.mocked(nativeAuthClient.signInChallenge).mockResolvedValueOnce({ challenge_type: 'redirect', continuation_token: 'redirect' });
  await press('verify_saved_contact');
  await press('enter_registered_contact');
  expect(input().value).toBe('');
  expect(confirmDeletion).not.toHaveBeenCalled();
});

it('opens manual entry instead of looping back to the saved address when changing contact', async () => {
  await openSheet('saved@example.com');
  await press('verify_saved_contact');
  await Renderer.act(async () => { otp().onChangeEmail(); });
  expect(input().value).toBe('');
  expect(confirmDeletion).not.toHaveBeenCalled();
});
