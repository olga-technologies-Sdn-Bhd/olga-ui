jest.mock('react-native-app-auth', () => ({ authorize: jest.fn() }));
jest.mock('react-native-keychain', () => ({ setGenericPassword: jest.fn() }));
jest.mock('../src/config/environments/selected', () => jest.requireActual('../src/config/environments/prod'));
jest.mock('../src/errors/crashReports', () => ({ reportError: jest.fn() }));
jest.mock('../src/analytics/analytics', () => ({ trackEvent: jest.fn(), trackApi: jest.fn() }));

const alias = 'alias@privaterelay.appleid.com';
function token(claims: object) {
  const payload = require('buffer').Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `header.${payload}.signature`;
}

describe.each(['ios', 'android'])('Apple deletion on %s', os => {
  let auth: typeof import('../src/auth/useEntraLogin');
  let authorize: jest.Mock;

  beforeEach(() => {
    jest.resetModules();
    jest.doMock('react-native', () => ({ Platform: { OS: os } }));
    authorize = require('react-native-app-auth').authorize;
    auth = require('../src/auth/useEntraLogin');
  });

  it('requests fresh Apple proof with the production callback and keeps the session untouched', async () => {
    const idToken = token({ email: alias });
    authorize.mockResolvedValue({ idToken });
    await expect(auth.verifyAppleForDeletion(alias.toUpperCase())).resolves.toEqual({
      provider: 'EMAIL', value: alias, verification_token: idToken,
    });
    expect(authorize).toHaveBeenCalledWith(expect.objectContaining({
      redirectUrl: os === 'ios' ? 'olga://auth/' : 'olga://auth',
      usePKCE: true,
      additionalParameters: { domain_hint: 'apple', prompt: 'login', max_age: '0' },
    }));
    expect(require('react-native-keychain').setGenericPassword).not.toHaveBeenCalled();
  });

  it('keeps the member bearer separate from the Apple proof when posting deletion', async () => {
    const { coreApi } = require('../src/api/core');
    const { setAccessTokenProvider } = require('../src/api/client');
    const idToken = token({ emails: [alias] });
    authorize.mockResolvedValue({ idToken });
    const proof = await auth.verifyAppleForDeletion(null);
    setAccessTokenProvider(() => 'member-session');
    const original = global.fetch;
    const request = jest.fn().mockResolvedValue({
      ok: true, status: 202,
      text: async () => JSON.stringify({ privacy_request_id: 'request-1', request_type: 'DELETE', status: 'PROCESSING' }),
    });
    global.fetch = request;
    try {
      await coreApi.requestAccountDeletion(proof, { idempotencyKey: 'one-request' });
      expect(request).toHaveBeenCalledTimes(1);
      const [url, options] = request.mock.calls[0];
      expect(url).toMatch(/\/v1\/me\/privacy-requests$/);
      expect(options.method).toBe('POST');
      expect(options.headers).toMatchObject({ Authorization: 'Bearer member-session', 'Idempotency-Key': 'one-request' });
      expect(JSON.parse(options.body)).toEqual({
        request_type: 'DELETE', confirmed: true,
        proof: { provider: 'EMAIL', value: alias, verification_token: idToken },
      });
    } finally {
      global.fetch = original;
    }
  });

  it('checks only the receipt after session loss without repeating the deletion POST', async () => {
    const { coreApi } = require('../src/api/core');
    const { setAccessTokenProvider } = require('../src/api/client');
    setAccessTokenProvider(() => 'old-session');
    const original = global.fetch;
    const request = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    global.fetch = request;
    try {
      expect(await coreApi.checkDeletionReceipt('original-key', 'receipt-secret')).toBe(true);
      expect(request).toHaveBeenCalledTimes(1);
      const [url, options] = request.mock.calls[0];
      expect(url).toMatch(/\/v1\/auth\/deletion-receipt$/);
      expect(options.method).toBe('GET');
      expect(options.headers).toMatchObject({ Authorization: 'DeletionReceipt receipt-secret', 'Idempotency-Key': 'original-key' });
      expect(options.body).toBeUndefined();
    } finally {
      global.fetch = original;
    }
  });

  it('requires an accepted deletion receipt before reporting success', async () => {
    const { coreApi } = require('../src/api/core');
    const original = global.fetch;
    const proof = { provider: 'EMAIL', value: alias, verification_token: 'test-proof' };
    const receipt = { privacy_request_id: 'request-1', request_type: 'DELETE', status: 'PROCESSING' };
    const headers = { get: () => null };
    try {
      for (const body of [null, { ...receipt, status: 'OPEN' }, { ...receipt, request_type: 'EXPORT' },
        { ...receipt, privacy_request_id: '' }]) {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 202, headers, text: async () => JSON.stringify(body) });
        await expect(coreApi.requestAccountDeletion(proof, { idempotencyKey: 'retry' }))
          .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
      }
      global.fetch = jest.fn().mockResolvedValue({
        ok: false, status: 409, headers, text: async () => JSON.stringify({ code: 'PRIVACY_REQUEST_ALREADY_OPEN' }),
      });
      await expect(coreApi.requestAccountDeletion(proof, { idempotencyKey: 'retry' }))
        .rejects.toMatchObject({ status: 409, code: 'PRIVACY_REQUEST_ALREADY_OPEN' });
    } finally {
      global.fetch = original;
    }
  });

  it('rejects missing, unverified and unrelated identities', async () => {
    for (const idToken of ['', 'malformed', token({ email: alias, email_verified: false }), token({ email: 'other@example.org' })]) {
      authorize.mockResolvedValue({ idToken });
      await expect(auth.verifyAppleForDeletion(alias)).rejects.toThrow();
    }
  });

  it('does not fall back to cached credentials on cancellation', async () => {
    const cancelled = new Error('User cancelled');
    authorize.mockRejectedValue(cancelled);
    await expect(auth.verifyAppleForDeletion(alias)).rejects.toBe(cancelled);
    expect(auth.isUserCancelledLogin(cancelled)).toBe(true);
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
