jest.mock('react-native-app-auth', () => ({ authorize: jest.fn() }));
jest.mock('react-native-keychain', () => ({ setGenericPassword: jest.fn() }));
jest.mock('../src/config/environments/selected', () => jest.requireActual('../src/config/environments/prod'));
jest.mock('../src/errors/crashReports', () => ({ reportError: jest.fn() }));
jest.mock('../src/analytics/analytics', () => ({ trackEvent: jest.fn(), trackApi: jest.fn() }));

const alias = 'alias@privaterelay.appleid.com';
describe.each(['ios', 'android'])('Social account deletion on %s', os => {
  let auth: typeof import('../src/auth/interactive');
  let native: jest.Mock;
  let resolve: jest.Mock;
  let openURL: jest.Mock;
  let callback: (event: { url: string }) => void;
  const ticket = 'a'.repeat(64);

  beforeEach(() => {
    jest.resetModules();
    native = jest.fn().mockResolvedValue(JSON.stringify({ token: 'fresh-id-token', code: 'short-lived-code' }));
    openURL = jest.fn(async () => callback({ url: 'olgaapp://apple/complete' }));
    jest.doMock('react-native', () => ({
      Platform: { OS: os },
      AppState: { addEventListener: () => ({ remove: jest.fn() }) },
      Linking: { openURL, addEventListener: (_: string, fn: typeof callback) => {
        callback = fn;
        return { remove: jest.fn() };
      } },
    }));
    jest.doMock('../src/bluetooth/specs/NativeOlgaSignIn', () => ({ authenticate: native }));
    const { coreApi } = require('../src/api/core');
    coreApi.challenge = jest.fn().mockResolvedValue({ ticket, nonce: 'nonce', state: 'state', apple_enabled: true, google_audience: 'google-web-client' });
    resolve = coreApi.resolveIdentity = jest.fn().mockResolvedValue({
      status: 'EXISTING_MEMBER', expires_at: new Date(Date.now() + 60000).toISOString(),
    });
    auth = require('../src/auth/interactive');
  });

  it('verifies Google with the Core challenge and never sends a raw provider token in the deletion request', async () => {
    native.mockResolvedValueOnce(JSON.stringify({ token: 'google-id-token' }));
    const proof = await auth.socialOwnershipProof('GOOGLE');
    expect(proof).toEqual({ provider: 'GOOGLE', value: 'GOOGLE', verification_token: ticket });
    expect(native).toHaveBeenCalledWith('GOOGLE', 'nonce', 'google-web-client');
    expect(resolve.mock.calls[0][0]).toMatchObject({ ticket, provider: 'GOOGLE', verification_token: 'google-id-token' });
    expect(openURL).not.toHaveBeenCalled();
    expect(require('react-native-app-auth').authorize).not.toHaveBeenCalled();
  });

  it('requests a fresh Apple proof and keeps credentials off the app return link', async () => {
    await expect(auth.socialOwnershipProof('APPLE')).resolves.toEqual({
      provider: 'APPLE', value: 'APPLE', verification_token: ticket,
    });
    if (os === 'ios') {
      expect(native).toHaveBeenCalledWith('APPLE', 'nonce', '');
      expect(resolve.mock.calls[0][0]).toMatchObject({ provider: 'APPLE', verification_token: 'fresh-id-token', authorization_code: 'short-lived-code' });
    } else {
      expect(openURL.mock.calls[0][0]).toMatch(/^https:\/\/appleid\.apple\.com\/auth\/authorize\?/);
      expect(openURL.mock.calls[0][0]).not.toContain(ticket);
      expect(resolve.mock.calls[0][0]).toMatchObject({ provider: 'APPLE_WEB', ticket });
    }
    expect(require('react-native-app-auth').authorize).not.toHaveBeenCalled();
    expect(require('react-native-keychain').setGenericPassword).not.toHaveBeenCalled();
  });

  it('keeps the member bearer separate from the Apple proof when posting deletion', async () => {
    const { coreApi } = require('../src/api/core');
    const { setAccessTokenProvider } = require('../src/api/client');
    const proof = await auth.socialOwnershipProof('APPLE');
    setAccessTokenProvider(() => 'member-session');
    const original = globalThis.fetch;
    const request = jest.fn().mockResolvedValue({
      ok: true, status: 202,
      text: async () => JSON.stringify({ privacy_request_id: 'request-1', request_type: 'DELETE', status: 'PROCESSING' }),
    });
    globalThis.fetch = request;
    try {
      await coreApi.requestAccountDeletion(proof, { idempotencyKey: 'one-request' });
      expect(request).toHaveBeenCalledTimes(1);
      const [url, options] = request.mock.calls[0];
      expect(url).toMatch(/\/v1\/me\/privacy-requests$/);
      expect(options.method).toBe('POST');
      expect(options.headers).toMatchObject({ Authorization: 'Bearer member-session', 'Idempotency-Key': 'one-request' });
      expect(JSON.parse(options.body)).toEqual({
        request_type: 'DELETE', confirmed: true,
        proof: { provider: 'APPLE', value: 'APPLE', verification_token: ticket },
      });
    } finally {
      globalThis.fetch = original;
    }
  });

  it('checks only the receipt after session loss without repeating the deletion POST', async () => {
    const { coreApi } = require('../src/api/core');
    const { setAccessTokenProvider } = require('../src/api/client');
    setAccessTokenProvider(() => 'old-session');
    const original = globalThis.fetch;
    const request = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    globalThis.fetch = request;
    try {
      expect(await coreApi.checkDeletionReceipt('original-key', 'receipt-secret')).toBe(true);
      expect(request).toHaveBeenCalledTimes(1);
      const [url, options] = request.mock.calls[0];
      expect(url).toMatch(/\/v1\/auth\/deletion-receipt$/);
      expect(options.method).toBe('GET');
      expect(options.headers).toMatchObject({ Authorization: 'DeletionReceipt receipt-secret', 'Idempotency-Key': 'original-key' });
      expect(options.body).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('requires an accepted deletion receipt before reporting success', async () => {
    const { coreApi } = require('../src/api/core');
    const original = globalThis.fetch;
    const proof = { provider: 'EMAIL', value: alias, verification_token: 'test-proof' };
    const receipt = { privacy_request_id: 'request-1', request_type: 'DELETE', status: 'PROCESSING' };
    const headers = { get: () => null };
    try {
      for (const body of [null, { ...receipt, status: 'OPEN' }, { ...receipt, request_type: 'EXPORT' },
        { ...receipt, privacy_request_id: '' }]) {
        globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, status: 202, headers, text: async () => JSON.stringify(body) });
        await expect(coreApi.requestAccountDeletion(proof, { idempotencyKey: 'retry' }))
          .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
      }
      globalThis.fetch = jest.fn().mockResolvedValue({
        ok: false, status: 409, headers, text: async () => JSON.stringify({ code: 'PRIVACY_REQUEST_ALREADY_OPEN' }),
      });
      await expect(coreApi.requestAccountDeletion(proof, { idempotencyKey: 'retry' }))
        .rejects.toMatchObject({ status: 409, code: 'PRIVACY_REQUEST_ALREADY_OPEN' });
    } finally {
      globalThis.fetch = original;
    }
  });

  it('rejects an unregistered Apple identity', async () => {
    resolve.mockResolvedValueOnce({ status: 'NEW_MEMBER', expires_at: new Date().toISOString() });
    await expect(auth.socialOwnershipProof('APPLE')).rejects.toMatchObject({ code: 'CONTACT_ACCOUNT_MISMATCH' });
  });

  it('does not fall back to cached credentials on cancellation', async () => {
    native.mockRejectedValueOnce({ code: 'SIGN_IN_CANCELLED' });
    openURL.mockImplementationOnce(async () => callback({ url: 'olgaapp://apple/cancel' }));
    await expect(auth.socialOwnershipProof('APPLE')).rejects.toMatchObject({ code: 'SIGN_IN_CANCELLED' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('reports the native category without transmitting the callback or raw error', () => {
    const { reportDeletionFailure } = require('../src/errors/deletionReports');
    const { reportError } = require('../src/errors/crashReports');
    const { trackEvent } = require('../src/analytics/analytics');
    const error = new Error(`org.openid.appauth.general error -15. olga://auth/?code=secret ${alias}`);
    reportDeletionFailure('verification', 'apple', error);
    expect(trackEvent).toHaveBeenCalledWith('account_delete_failed', expect.objectContaining({
      platform: os, method: 'apple', stage: 'verification', code: 'appauth_general_-15',
    }));
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([trackEvent.mock.calls, reportError.mock.calls])).not.toMatch(/secret|privaterelay|olga:\/\//);
    expect(reportError.mock.calls[0][1].message).toBe('');
  });
});
