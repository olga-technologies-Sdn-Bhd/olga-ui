import React from 'react';
import Renderer from 'react-test-renderer';
import { socialLogin } from '../src/auth/interactive';
import { ApiError, withRetries } from '../src/api/client';
import { coreApi } from '../src/api/core';
import { startEmailProof } from '../src/auth/useEntraLogin';
import { SignUpScreen } from '../src/screens/auth/SignUpScreen';

jest.mock('react-native', () => ({
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  Keyboard: { dismiss: jest.fn() }, Platform: { OS: 'ios' }, Settings: { get: () => 'en_MY' },
  StyleSheet: { create: (styles: object) => styles },
  Text: 'Text', TextInput: 'TextInput', View: 'View',
}));
jest.mock('lucide-react-native', () => ({ UserRound: 'UserRound', ChevronLeft: 'ChevronLeft' }));
jest.mock('../src/analytics/analytics', () => ({ trackApi: jest.fn() }));
jest.mock('../src/api/client', () => {
  const client = jest.requireActual('../src/api/client');
  return { ...client, withRetries: jest.fn(client.withRetries) };
});
jest.mock('../src/api/core', () => ({ coreApi: {
  challenge: jest.fn(), resolveIdentity: jest.fn(), sendPhoneCode: jest.fn(), checkPhoneCode: jest.fn(),
} }));
jest.mock('../src/api/warmup', () => ({ warmUpApis: jest.fn() }));
jest.mock('../src/auth/nativeAuthClient', () => ({
  isUserAlreadyExists: () => false, isInvalidCode: () => false, isExpiredSession: () => false,
}));
jest.mock('../src/auth/useEntraLogin', () => ({ startEmailProof: jest.fn() }));
jest.mock('../src/bluetooth/specs/NativeOlgaSignIn', () => null);
jest.mock('../src/auth/interactive', () => ({ ...jest.requireActual('../src/auth/interactive'), socialLogin: jest.fn() }));
jest.mock('../src/config/env', () => ({}));
jest.mock('../src/errors/openLink', () => ({}));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/theme/typography', () => ({ fonts: {}, semibold: '600', touchTarget: 44 }));
jest.mock('../src/components/Button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('../src/components/OlgaMark', () => ({ OlgaMark: 'OlgaMark' }));
jest.mock('../src/components/OlgaSpinner', () => ({ OlgaSpinner: 'OlgaSpinner' }));
jest.mock('../src/components/Pressable', () => ({ Pressable: 'Pressable' }));
jest.mock('../src/components/Screen', () => ({ Screen: 'Screen' }));
jest.mock('../src/components/SocialSignInButton', () => ({ SocialSignInButton: 'SocialSignInButton' }));
const mockCompleteLogin = jest.fn();
jest.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ completeLogin: mockCompleteLogin, clearNotice: jest.fn() }),
}));

describe('mobile sign-in', () => {
  let screen: ReturnType<typeof Renderer.create>;
  const press = (label: string) => Renderer.act(async () => { await screen.root.findByProps({ label }).props.onPress(); });
  const numberField = () => screen.root.findByProps({ placeholder: '+60 12 345 6789' });
  const otp = () => screen.root.findByProps({ codeLength: 6 });

  beforeEach(async () => {
    jest.clearAllMocks();
    await Renderer.act(async () => { screen = Renderer.create(<SignUpScreen />); });
    await press('Sign in');
    await press('Continue with mobile');
    expect(numberField().props.value.trim()).toBe('+60');
    await Renderer.act(async () => { numberField().props.onChangeText('012-345 6789'); });
  });

  afterEach(async () => {
    await Renderer.act(async () => { screen.unmount(); });
  });

  it.each([
    { status: 409, code: 'PHONE_VERIFICATION_IN_PROGRESS', message: 'still being processed' },
    { status: 422, code: 'PHONE_VERIFICATION_BLOCKED', message: "can't send a code" },
    { status: 429, code: 'PHONE_VERIFICATION_RATE_LIMITED', message: 'wait 45 seconds' },
  ])('keeps the entered number after $code without resubmitting', async ({ status, code, message }) => {
    const error = new ApiError(status, code, 'private provider detail');
    if (status === 429) error.retryAfterSeconds = 45;
    jest.mocked(coreApi.sendPhoneCode).mockRejectedValueOnce(error);
    await press('Send code');
    expect(screen.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toContain(message);
    expect(numberField().props.value).toBe('012-345 6789');
    expect(coreApi.sendPhoneCode).toHaveBeenCalledTimes(1);
    expect(coreApi.checkPhoneCode).not.toHaveBeenCalled();
    expect(withRetries).not.toHaveBeenCalled();
  });

  it('requires an explicit second send after failure and checks a submitted code once', async () => {
    const unavailable = new ApiError(503, 'PHONE_VERIFICATION_UNAVAILABLE', 'offline');
    const send = jest.mocked(coreApi.sendPhoneCode);
    send.mockRejectedValueOnce(unavailable).mockResolvedValueOnce({ status: 'PENDING' });
    jest.mocked(coreApi.checkPhoneCode).mockRejectedValueOnce(unavailable);
    await press('Send code');
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toContain('temporarily unavailable');
    await press('Send code');
    expect(send).toHaveBeenCalledTimes(2);
    const keys = send.mock.calls.map(([, options]) => options?.idempotencyKey);
    expect(keys).toEqual([expect.any(String), expect.any(String)]);
    expect(keys[0]).not.toBe(keys[1]);
    expect(otp().props.resendCooldownS).toBe(60);
    expect(screen.root.findByProps({ track: 'otp_resend' }).props.disabled).toBe(true);
    await Renderer.act(async () => {
      await expect(otp().props.onSubmit('123456')).rejects.toThrow('temporarily unavailable');
    });
    expect(coreApi.checkPhoneCode).toHaveBeenCalledTimes(1);
    expect(withRetries).not.toHaveBeenCalled();
  });

  it('uses the same normalized Malaysian number for send, check and sign-in', async () => {
    jest.mocked(coreApi.sendPhoneCode).mockResolvedValueOnce({ status: 'PENDING' });
    jest.mocked(coreApi.checkPhoneCode).mockResolvedValueOnce({ verification_token: 'proof', expires_at: '2099-01-01T00:00:00Z' });
    (coreApi.challenge as jest.Mock).mockResolvedValueOnce({ ticket: 'ticket' });
    jest.mocked(coreApi.resolveIdentity).mockResolvedValueOnce({ status: 'EXISTING_MEMBER', expires_at: '2099-01-01T00:00:00Z' });
    await press('Send code');
    await Renderer.act(async () => { await otp().props.onSubmit('123456'); });
    const phone = '+60123456789';
    expect(coreApi.sendPhoneCode).toHaveBeenCalledWith(phone, { idempotencyKey: expect.any(String) });
    expect(coreApi.checkPhoneCode).toHaveBeenCalledWith(phone, '123456', { idempotencyKey: expect.any(String) });
    expect(coreApi.resolveIdentity).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'PHONE', value: phone, verification_token: 'proof',
    }), expect.any(Object));
    expect(mockCompleteLogin).toHaveBeenCalledTimes(1);
    expect(withRetries).not.toHaveBeenCalled();
    expect(startEmailProof).not.toHaveBeenCalled();
  });
});

it.each([
  { email: ' OLGA.AppleReview@gmail.com ', enabled: true, review: true, signup: false, retry: false },
  { email: 'olga.applereview@gmail.com', enabled: true, review: true, signup: false, retry: true },
  { email: 'olga.applereview@gmail.com', enabled: false, review: false, signup: false, retry: false },
  { email: 'olga.applereview@gmail.com', enabled: true, review: false, signup: true, retry: false },
  { email: 'member@example.org', enabled: true, review: false, signup: false, retry: false },
])('email $email enabled=$enabled signup=$signup retry=$retry', async ({ email, enabled, review, signup, retry }) => {
  jest.clearAllMocks();
  (coreApi.challenge as jest.Mock).mockResolvedValue({ ticket: 'ticket', app_review_enabled: enabled });
  (coreApi.resolveIdentity as jest.Mock).mockResolvedValue({ status: 'EXISTING_MEMBER', expires_at: '2099-01-01T00:00:00Z' });
  (startEmailProof as jest.Mock).mockResolvedValue({ mode: 'otp', codeLength: 6, pending: {} });
  let screen!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { screen = Renderer.create(<SignUpScreen />); });
  const press = (label: string) => Renderer.act(async () => { await screen.root.findByProps({ label }).props.onPress(); });
  await press(signup ? 'Get started' : 'Sign in');
  await press('Continue with email');
  await Renderer.act(async () => { screen.root.findByProps({ placeholder: 'you@example.com' }).props.onChangeText(email); });
  await press('Send code');
  const otp = screen.root.findByProps({ codeLength: review ? 8 : 6 });
  const input = screen.root.findByProps({ accessibilityLabel: 'Verification code' });
  expect(input.props.secureTextEntry).toBe(review);
  expect(input.props.autoComplete).toBe(review ? 'off' : 'one-time-code');
  if (review) {
    if (retry) mockCompleteLogin.mockRejectedValueOnce(new Error('offline'));
    expect(coreApi.challenge).toHaveBeenCalledWith({ appReview: true });
    expect(startEmailProof).not.toHaveBeenCalled();
    expect(coreApi.sendPhoneCode).not.toHaveBeenCalled();
    expect(otp.props.onResend).toBeUndefined();
    const code = '0'.repeat(8);
    await Renderer.act(async () => { await otp.props.onSubmit(code); });
    expect(coreApi.checkPhoneCode).not.toHaveBeenCalled();
    expect(coreApi.resolveIdentity).toHaveBeenCalledWith(expect.objectContaining({
      ticket: 'ticket', provider: 'APP_REVIEW', value: 'olga.applereview@gmail.com', verification_token: code,
    }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
    expect(mockCompleteLogin).toHaveBeenCalledWith(expect.objectContaining({ provider: 'EMAIL', existing: true, ticket: 'ticket' }));
    if (retry) {
      expect(screen.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toContain('try again');
      await press('Continue');
      expect(mockCompleteLogin).toHaveBeenCalledTimes(2);
      expect(coreApi.resolveIdentity).toHaveBeenCalledTimes(1);
    }
  } else {
    expect(startEmailProof).toHaveBeenCalledWith(email);
    expect(otp.props.onResend).toEqual(expect.any(Function));
    expect(coreApi.resolveIdentity).not.toHaveBeenCalled();
    if (enabled) expect(coreApi.challenge).not.toHaveBeenCalled();
  }
  await Renderer.act(async () => { screen.unmount(); });
});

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
