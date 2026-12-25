import * as Keychain from 'react-native-keychain';
import { coreApi } from '../api/core';
import { secureRandomBase64 } from '../bluetooth/bleDiscovery';
import { keychainService } from '../config/env';

const service = keychainService('olga.deletion-receipt');
const lifetime = 24 * 60 * 60 * 1000;
type Receipt = { memberId: string; key: string; secret: string; expires: number };
let pending: Receipt | null = null;

// Keep only the receipt capability, never an email, OTP, session or identity token.
export async function restoreDeletionReceipt() {
  try {
    const saved = await Keychain.getGenericPassword({ service });
    if (!saved) return;
    const item: Receipt = JSON.parse(saved.password);
    if (typeof item.memberId === 'string' && typeof item.key === 'string' &&
        typeof item.secret === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(item.secret) &&
        Number.isFinite(item.expires) && item.expires > Date.now()) {
      pending = item;
    } else {
      await Keychain.resetGenericPassword({ service });
    }
  } catch { /* An inaccessible receipt cannot confirm a deletion. */ }
}

export function pendingReceipt(memberId: string) {
  return pending?.memberId === memberId && pending.expires > Date.now() ? pending : null;
}

export async function beginDeletionReceipt(memberId: string, key: string) {
  const existing = pendingReceipt(memberId);
  if (existing?.key === key) return existing;
  const secret = secureRandomBase64(32);
  if (!secret) throw new Error('Could not generate a private deletion receipt.');
  const receipt = { memberId, key, secret, expires: Date.now() + lifetime };
  // Persist before submitting so a terminated app can check the outcome at launch.
  const saved = await Keychain.setGenericPassword(service, JSON.stringify(receipt), {
    service, accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  if (!saved) throw new Error('Could not save a private deletion receipt.');
  pending = receipt;
  return receipt;
}

export async function clearDeletionReceipt(memberId: string) {
  if (pending?.memberId !== memberId) return;
  pending = null;
  await Keychain.resetGenericPassword({ service });
}

export async function deletionConfirmed(memberId: string) {
  const receipt = pendingReceipt(memberId);
  if (!receipt) return false;
  try {
    const accepted = await coreApi.checkDeletionReceipt(receipt.key, receipt.secret);
    return accepted && pendingReceipt(memberId) === receipt;
  } catch {
    // A timeout, 401, 404 or unavailable older API is not evidence of acceptance.
    return false;
  }
}
