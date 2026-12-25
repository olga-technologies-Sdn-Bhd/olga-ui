import * as Keychain from 'react-native-keychain';
import { coreApi } from '../src/api/core';
import { beginDeletionReceipt, clearDeletionReceipt, deletionConfirmed, pendingReceipt, restoreDeletionReceipt } from '../src/auth/deletionReceipt';

jest.mock('../src/api/core', () => ({ coreApi: { checkDeletionReceipt: jest.fn() } }));
jest.mock('../src/bluetooth/bleDiscovery', () => ({ secureRandomBase64: () => 'A'.repeat(43) + '=' }));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
}));

const check = coreApi.checkDeletionReceipt as jest.Mock;
afterEach(async () => {
  await clearDeletionReceipt('member');
  jest.clearAllMocks();
});

it('uses the original capability on retry and can recover after a restart', async () => {
  const receipt = await beginDeletionReceipt('member', 'key');
  expect(await beginDeletionReceipt('member', 'key')).toBe(receipt);
  expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1);
  const saved = (Keychain.setGenericPassword as jest.Mock).mock.calls[0][1];
  expect(Object.keys(JSON.parse(saved)).sort()).toEqual(['expires', 'key', 'memberId', 'secret']);
  await clearDeletionReceipt('member');
  (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({ password: saved });
  await restoreDeletionReceipt();
  expect(await deletionConfirmed('other')).toBe(false);
  expect(check).not.toHaveBeenCalled();
  check.mockResolvedValueOnce(true);
  expect(await deletionConfirmed('member')).toBe(true);
  expect(check).toHaveBeenCalledWith('key', receipt.secret);
});

it('keeps an uncertain request on network loss and never infers success from a rejected session', async () => {
  const receipt = await beginDeletionReceipt('member', 'key');
  for (const status of [0, 401, 404, 503]) {
    check.mockRejectedValueOnce({ status });
    expect(await deletionConfirmed('member')).toBe(false);
    expect(pendingReceipt('member')).toBe(receipt);
  }
  check.mockResolvedValueOnce(false);
  expect(await deletionConfirmed('member')).toBe(false);
});

it('ignores an expired receipt or a late response for a cleared request', async () => {
  const receipt = await beginDeletionReceipt('member', 'key');
  check.mockImplementationOnce(async () => { await clearDeletionReceipt('member'); return true; });
  expect(await deletionConfirmed('member')).toBe(false);
  (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({
    password: JSON.stringify({ ...receipt, expires: Date.now() - 1 }),
  });
  await restoreDeletionReceipt();
  expect(pendingReceipt('member')).toBeNull();
});
