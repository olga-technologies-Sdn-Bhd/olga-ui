import { destination, wasCancelled } from '../src/auth/interactive';

jest.mock('../src/api/core', () => ({ coreApi: {} }));
jest.mock('../src/api/client', () => ({}));
jest.mock('../src/config/env', () => ({}));
jest.mock('../src/bluetooth/specs/NativeOlgaSignIn', () => null);

it('requires an explicit decision before switching intent', () => {
  expect(destination('signup', true)).toBe('already');
  expect(destination('signin', false)).toBe('missing');
  expect(destination('signup', false)).toBe('name');
  expect(destination('signin', true)).toBe('finish');
});

it('treats a dismissed provider sheet separately from failed verification', () => {
  expect(wasCancelled({ code: 'SIGN_IN_CANCELLED' })).toBe(true);
  expect(wasCancelled({ code: 'PROVIDER_VERIFICATION_FAILED' })).toBe(false);
});
