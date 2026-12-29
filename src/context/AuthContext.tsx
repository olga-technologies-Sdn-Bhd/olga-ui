import { AppState } from 'react-native';
import { beginDeletionReceipt, clearDeletionReceipt, deletionConfirmed, pendingReceipt, restoreDeletionReceipt } from '../auth/deletionReceipt';
import { apiSessionRevision, invalidateApiSessionRequests, clearApiSession, getApiSessionToken, getApiSessionMemberId, hasApiSession, onApiSessionRejected, rejectApiSession, restoreApiSession } from '../auth/apiSession';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, newIdempotencyKey, setAccessTokenProvider, setMemberIdProvider, setSessionRejectedHandler, withRetries } from '../api/client';
import { clearCache } from '../api/offlineCache';
import { clearConnectedContacts } from '../sci/connectedContacts';
import { setStepReminderOwner } from '../reminders/stepReminder';
import { forgetAllSources } from '../sci/contactSources';
import { coreApi } from '../api/core';
import { showDialog } from '../components/DialogHost';
import type { ContactProvider, DeletionProof, Profile } from '../api/types';
import { clearNearby } from '../nearby/store';
import { registerDevice, removeDevice } from '../chat/device';
import { clearSocial, Verified } from '../auth/interactive';
import { removeSetup, requiresSetup } from '../auth/setupProgress';
import { removeMemberPrefs } from './memberPrefsStore';
import { onPushTokenChange, pushRegistration } from '../push/push';
import { clearPendingText } from '../chat/textOutbox';
import {
  activateMember,
  isPhoneKey,
  MemberApi,
  MemberStore,
  normalizeEmail,
  phoneKey,
  refreshMember,
  StoredMember,
  withMember,
  withoutMember,
} from '../auth/memberSession';
import { loadMemberStore, saveMemberStore } from '../auth/memberStore';
import { clearSession as clearLegacySession } from '../auth/useEntraLogin';
import { trackEvent } from '../analytics/analytics';
import { reportDeletionFailure } from '../errors/deletionReports';

type AuthState = {
  isAuthenticated: boolean;
  isRestoring: boolean;
  needsOnboarding: boolean;
  email: string | null;
  memberId: string | null;
  name: string | null;
  mobile: string | null;
  completeLogin: (verified: Verified, name?: string) => Promise<void>;
  social: StoredMember['social'];
  needsWorkSetup: boolean;
  startWorkSetup: () => void;
  finishWorkSetup: (id: string) => void;
  logOut: () => Promise<void>;
  contactUpdated: (profile: Profile, provider: ContactProvider, value: string) => Promise<boolean>;
  // Files the deletion request with Core, then signs out and forgets this
  // member on the phone. Throws ApiError on failure (still signed in). Pass
  // the same idempotencyKey when retrying.
  deleteAccount: (idempotencyKey: string, proof: DeletionProof) => Promise<void>;
  // One-off message for the sign-in screen (after a deletion request).
  notice: string | null;
  clearNotice: () => void;
};

export const DELETION_NOTICE = "Your account has been deactivated, and your data is being deleted. You've been signed out.";

const AuthContext = createContext<AuthState | undefined>(undefined);

// The reads that decide who signs in are retried while Core wakes up (dev
// scales to zero), instead of one long wait that can run out.
const memberApi: MemberApi = {
  getMyProfile: (_memberId) => withRetries((timeoutMs) => coreApi.getMyProfile({ timeoutMs })),
  updateMyProfile: (_memberId, body, ifMatch) => coreApi.updateMyProfile(body, ifMatch),
  // Lookup changes nothing, so one key for every attempt is enough.
  lookupMember: (email) => {
    const idempotencyKey = newIdempotencyKey();
    return withRetries((timeoutMs) => coreApi.lookupMember(email, { idempotencyKey, timeoutMs }));
  },
  lookupMemberByPhone: (phone, verificationToken) => {
    const idempotencyKey = newIdempotencyKey();
    return coreApi.lookupMemberByPhone(phone, verificationToken, { idempotencyKey });
  },
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<MemberStore | null>(null);
  const [member, setMember] = useState<StoredMember | null>(null);
  const memberRef = useRef<StoredMember | null>(null);
  const restoreChecked = useRef(false);
  const endingSession = useRef(false);
  const [restoreLookup, setRestoreLookup] = useState(true);
  const [receiptRetry, setReceiptRetry] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);

  const [needsWorkSetup, setNeedsWorkSetup] = useState(false);
  const [requiredFor, setRequiredFor] = useState<string | null>(null);
  const applyMember = useCallback((next: StoredMember | null) => {
    void setStepReminderOwner(next?.member_id ?? null);
    // Imported address books belong to whoever connected them.
    if (next?.member_id !== memberRef.current?.member_id) clearConnectedContacts();
    if (!next) {
      setNeedsWorkSetup(false);
      setRequiredFor(null);
    }
    memberRef.current = next;
    setMember(next);
  }, []);

  const persist = useCallback(async (next: MemberStore) => {
    setStore(next);
    await saveMemberStore(next);
  }, []);

  // A direct 202 and a recovered receipt use exactly the same cleanup.
  const finishDeletion = useCallback(async (memberId: string) => {
    memberRef.current = null;
    await setStepReminderOwner(null);
    const cleanupFailed = (error: unknown) => reportDeletionFailure('cleanup', 'none', error);
    await clearApiSession().catch(cleanupFailed);
    await forgetAllSources(memberId).catch(cleanupFailed);
    await removeMemberPrefs(memberId).catch(cleanupFailed);
    await removeSetup(memberId).catch(cleanupFailed);
    await clearSocial();
    await clearCache(memberId).catch(cleanupFailed);
    await clearPendingText(memberId).catch(cleanupFailed);
    await clearNearby(memberId).catch(cleanupFailed);
    await clearLegacySession().catch(cleanupFailed);
    const latest = await loadMemberStore();
    // The member may be cached under both an email address and a phone number.
    const members = Object.fromEntries(Object.entries(latest.members).filter(([, cached]) => cached.member_id !== memberId));
    await persist({ ...latest, members, current: null }).catch(cleanupFailed);
    setNotice(null);
    applyMember(null);
    showDialog('Account deletion requested', DELETION_NOTICE);
    await clearDeletionReceipt(memberId).catch(cleanupFailed);
  }, [applyMember, persist]);

  const recoverDeletion = useCallback(async (memberId: string) => {
    const revision = apiSessionRevision();
    if (!await deletionConfirmed(memberId) || revision !== apiSessionRevision() ||
        memberRef.current?.member_id !== memberId) return false;
    await finishDeletion(memberId);
    return true;
  }, [finishDeletion]);

  // A network drop can recover while the app stays open. Only poll for a
  // short time and never repeat a destructive action in the background.
  useEffect(() => {
    if (!receiptRetry || receiptRetry !== member?.member_id) return;
    const receipt = pendingReceipt(receiptRetry);
    if (!receipt) return;
    const delays = [3000, 10000, 30000];
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async (index: number) => {
      if (pendingReceipt(receiptRetry) !== receipt || memberRef.current?.member_id !== receiptRetry) return;
      if (AppState.currentState === 'active' && await recoverDeletion(receiptRetry)) return;
      if (cancelled) return;
      if (index + 1 < delays.length) timer = setTimeout(() => { void check(index + 1); }, delays[index + 1]);
      else setReceiptRetry(null);
    };
    timer = setTimeout(() => { void check(0); }, delays[0]);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [receiptRetry, member?.member_id, recoverDeletion]);

  // Cache identity and API credential are independent of the Entra login proof.
  useEffect(() => {
    setMemberIdProvider(() => memberRef.current?.member_id ?? null);
    setAccessTokenProvider(getApiSessionToken);
    setSessionRejectedHandler(async token => {
      if (token !== getApiSessionToken()) return;
      const id = memberRef.current?.member_id;
      if (id && pendingReceipt(id) && await recoverDeletion(id)) return;
      await rejectApiSession(token);
    });
    // Legacy browser credentials must never silently start a new session.
    void clearLegacySession().catch(() => undefined);
  }, [recoverDeletion]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      const id = memberRef.current?.member_id;
      if (state === 'active' && id && pendingReceipt(id)) void recoverDeletion(id);
    });
    return () => listener.remove();
  }, [recoverDeletion]);

  // Register an already granted token without presenting any permission UI.
  const signedInMemberId = member?.member_id;
  useEffect(() => {
    if (!signedInMemberId) return;
    const failed = (e: unknown) => {
      if (__DEV__) console.warn(`Device registration failed (${e instanceof ApiError ? e.code : 'unknown'})`);
    };
    const revision = apiSessionRevision();
    const current = () => revision === apiSessionRevision() && getApiSessionMemberId() === signedInMemberId;
    pushRegistration(false)
      .catch(() => null)
      .then((push) => current() ? registerDevice(push) : undefined)
      .catch(failed);
    return onPushTokenChange((push) => {
      if (current()) registerDevice(push).catch(failed);
    });
  }, [signedInMemberId]);

  useEffect(() => {
    Promise.all([loadMemberStore(), restoreApiSession(), restoreDeletionReceipt()]).then(async ([loaded]) => {
      const id = loaded.current ? loaded.members[loaded.current]?.member_id : undefined;
      // Resolve the local marker before allowing the navigator to render Home.
      if (id && id === getApiSessionMemberId() && !pendingReceipt(id)) {
        try {
          if (await requiresSetup(id)) setRequiredFor(id);
        } catch {
          setNotice("Couldn't read setup on this phone. Please sign in again.");
          setStore({ ...loaded, current: null });
          return;
        }
      }
      setStore(loaded);
    });
  }, []);

  const currentKey = store?.current;
  const [receiptChecked, setReceiptChecked] = useState(false);
  const storesLoaded = store !== null && receiptChecked;
  // Also covers the member lookup below, so the name question never flashes.
  const isRestoring = !storesLoaded || restoreLookup;
  // Reconcile before normal lookup, which may no longer find the erased account.
  useEffect(() => {
    if (!store || receiptChecked || restoreChecked.current) return;
    const key = store.current;
    const id = key ? store.members[key]?.member_id : undefined;
    if (!id || !pendingReceipt(id) || (getApiSessionMemberId() && getApiSessionMemberId() !== id)) {
      setReceiptChecked(true);
      return;
    }
    let cancelled = false;
    const revision = apiSessionRevision();
    void deletionConfirmed(id).then(async accepted => {
      if (cancelled) return;
      if (accepted && revision === apiSessionRevision()) {
        restoreChecked.current = true;
        await finishDeletion(id);
        setRestoreLookup(false);
      }
      setReceiptChecked(true);
    });
    return () => { cancelled = true; };
  }, [store, receiptChecked, finishDeletion]);

  // App start with a restored session + cached member: go in immediately,
  // then confirm the member with the backend in the background.
  useEffect(() => {
    if (!storesLoaded || restoreChecked.current || !store) return;
    restoreChecked.current = true;
    const expectedRevision = apiSessionRevision();
    const stillCurrent = () => expectedRevision === apiSessionRevision();
    const sessionKey = hasApiSession() ? store.current : null;
    const storedMember = sessionKey ? store.members[sessionKey] : undefined;
    const cached = storedMember && hasApiSession() && getApiSessionMemberId() === storedMember.member_id ? storedMember : undefined;
    if (!cached && store.current) {
      void persist({ ...store, current: null });
      setNotice('Please sign in again to continue.');
    }
    if (stillCurrent()) applyMember(cached ?? null);
    setRestoreLookup(false);
    if (!cached || !sessionKey) return;
    refreshMember(cached, memberApi).then(async (result) => {
      if (!stillCurrent()) return;
      if (memberRef.current?.member_id !== cached.member_id) return; // logged out meanwhile
      const latest = await loadMemberStore();
      if (!stillCurrent()) return;
      if (result.status === 'stale' || result.status === 'not_active') {
        // Clearing credentials advances the revision synchronously.
        const clearing = clearApiSession();
        const clearedRevision = apiSessionRevision();
        await clearing;
        if (clearedRevision !== apiSessionRevision() || memberRef.current?.member_id !== cached.member_id) return;
        applyMember(null);
        setNotice('This account is unavailable. Please sign in again.');
        await persist(withoutMember(latest, sessionKey));
      } else {
        await persist(withMember({ ...latest, current: sessionKey }, sessionKey, result.member));
        if (stillCurrent()) applyMember(result.member.social || (isPhoneKey(sessionKey) ? result.member.phone_verified : result.member.email_verified) === true ? result.member : null);
      }
    });
  }, [storesLoaded, store, applyMember, persist]);

  const startWorkSetup = useCallback(() => setNeedsWorkSetup(true), []);
  const finishWorkSetup = useCallback((id: string) => {
    if (memberRef.current?.member_id !== id) return;
    setRequiredFor(null);
    setNeedsWorkSetup(false);
  }, []);

  const completeLogin = useCallback(async (verified: Verified, name?: string) => {
    if (verified.existing !== (name === undefined) || Date.now() >= verified.expires)
      throw new ApiError(403, 'VERIFICATION_EXPIRED', 'Please verify again.');
    const revision = apiSessionRevision();
    const finish = (timeoutMs?: number) => coreApi.finishLogin(verified.ticket, name, { timeoutMs, idempotencyKey: verified.key });
    const result = verified.provider === 'PHONE' ? await finish() : await withRetries(finish);
    const social = result.social_provider ?? (verified.provider === 'APPLE' || verified.provider === 'GOOGLE' ? verified.provider : undefined);
    const phone = verified.provider === 'PHONE' ? verified.value : undefined;
    const key = social ? 'social:' + result.member_id : phone ? phoneKey(phone) : normalizeEmail(verified.value!);
    // Store only the member and the application's own session. Provider tokens and tickets stay in memory.
    let next: StoredMember = {
      member_id: result.member_id, display_name: result.display_name, etag: result.etag,
      email_verified: result.email_verified, phone_verified: result.phone_verified,
      profile_status: result.profile_status, phone, social,
    };
    if (next.profile_status === 'DRAFT') next = await activateMember(next, memberApi);
    const latest = await loadMemberStore();
    if (revision !== apiSessionRevision() || getApiSessionMemberId() !== next.member_id)
      throw new ApiError(401, 'SESSION_CHANGED', 'Please sign in again.');
    const required = await requiresSetup(next.member_id, !verified.existing);
    if (revision !== apiSessionRevision()) return;
    await persist(withMember({ ...latest, current: key }, key, next));
    if (revision !== apiSessionRevision()) return;
    setRequiredFor(required ? next.member_id : null);
    applyMember(next);
    trackEvent('login');
  }, [applyMember, persist]);

  const logOut = useCallback(async () => {
    if (endingSession.current) return;
    endingSession.current = true;
    invalidateApiSessionRequests();
    try {
      await setStepReminderOwner(null);
      setNeedsWorkSetup(false);
      await clearSocial();
      // Revoke the server session before clearing this device.
      await removeDevice().catch(() => {});
      await coreApi.revokeSession().catch(() => {});
      await clearApiSession();
      // What was kept on the phone for offline use goes with the session.
      memberRef.current = null;
      clearConnectedContacts();
      if (member?.member_id) await forgetAllSources(member.member_id).catch(() => undefined);
      if (member?.member_id) await Promise.all([clearCache(member.member_id), clearPendingText(member.member_id).catch(() => false)]);
      await clearLegacySession().catch(() => undefined);
      // Keep the member records so the same email signs straight back in.
      const latest = await loadMemberStore();
      await persist({ ...latest, current: null });
      applyMember(null);
    } finally { endingSession.current = false; }
  }, [applyMember, persist, member?.member_id]);

  useEffect(() => {
    onApiSessionRejected(() => {
      const id = memberRef.current?.member_id;
      const uncertain = id && pendingReceipt(id);
      void logOut().finally(() => setNotice(uncertain
        ? 'Your session ended. We could not confirm deletion. Sign in again to check your account.'
        : 'Your session ended. Please sign in again.'));
    });
    return () => onApiSessionRejected(null);
  }, [logOut]);

  const contactUpdated = useCallback(async (profile: Profile, provider: ContactProvider, value: string) => {
    const current = memberRef.current;
    if (!current || current.member_id !== profile.member_id) return false;
    const latest = await loadMemberStore();
    const key = latest.current;
    const members = Object.fromEntries(Object.entries(latest.members).filter(([, cached]) => cached.member_id !== current.member_id));
    const changedLogin = !current.social && key && (isPhoneKey(key)
      ? provider === 'PHONE' && key !== phoneKey(value)
      : provider === 'EMAIL' && key !== normalizeEmail(value));
    if (changedLogin || !key) {
      await persist({ current: null, members });
      await logOut();
      return true;
    }
    const next: StoredMember = { ...current, etag: profile.etag,
      email_verified: profile.email_verified, phone_verified: profile.phone_verified,
      phone: provider === 'PHONE' ? value : current.phone };
    await persist(withMember({ current: key, members }, key, next));
    applyMember(next);
    return false;
  }, [persist, logOut, applyMember]);

  const deleteAccount = useCallback(
    async (idempotencyKey: string, proof: DeletionProof) => {
      const memberId = member?.member_id;
      const memberKey = currentKey;
      if (!memberId || !memberKey || memberRef.current?.member_id !== memberId || getApiSessionMemberId() !== memberId)
        throw new ApiError(401, 'SESSION_CHANGED', 'Sign in again before deleting your account.');
      if (pendingReceipt(memberId) && await recoverDeletion(memberId)) return;
      const revision = apiSessionRevision();
      setReceiptRetry(null);
      const receipt = await beginDeletionReceipt(memberId, idempotencyKey).catch(() => {
        throw new ApiError(0, 'DELETION_STORAGE_UNAVAILABLE', 'Could not save the private receipt.');
      });
      if (revision !== apiSessionRevision() || memberRef.current?.member_id !== memberId || getApiSessionMemberId() !== memberId)
        throw new ApiError(401, 'SESSION_CHANGED', 'Sign in again before deleting your account.');
      try {
        await coreApi.requestAccountDeletion(proof, {
          idempotencyKey, headers: { 'X-Deletion-Receipt': receipt.secret },
        });
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 &&
            ![401, 408, 429].includes(error.status)) {
          await clearDeletionReceipt(memberId).catch(() => undefined);
        } else if (memberRef.current?.member_id === memberId) {
          if (await recoverDeletion(memberId)) return;
          setReceiptRetry(memberId);
        }
        // A missing member requires sign-up again, but does not confirm deletion.
        if (error instanceof ApiError && error.status === 404 && error.code === 'MEMBER_NOT_REGISTERED' &&
            memberRef.current?.member_id === memberId) {
          memberRef.current = null;
          await setStepReminderOwner(null);
          await forgetAllSources(memberId).catch(() => undefined);
          await clearCache(memberId);
          await clearPendingText(memberId).catch(() => false);
          await persist(withoutMember(await loadMemberStore(), memberKey));
          applyMember(null);
        }
        throw error;
      }
      if (memberRef.current?.member_id === memberId) await finishDeletion(memberId);
    },
    [member?.member_id, currentKey, applyMember, persist, finishDeletion, recoverDeletion]
  );

  const value = useMemo<AuthState>(
    () => ({
      isAuthenticated: member !== null,
      isRestoring,
      needsOnboarding: member !== null && member.member_id === requiredFor,
      social: member?.social,
      email: (member && !member.social && currentKey && !isPhoneKey(currentKey) ? currentKey : null),
      memberId: member?.member_id ?? null,
      name: member?.display_name ?? null,
      mobile: member?.phone ?? null,
      completeLogin,
      startWorkSetup,
      needsWorkSetup,
      finishWorkSetup,
      logOut,
      contactUpdated,
      deleteAccount,
      notice,
      clearNotice,
    }),
    [
      currentKey,
      isRestoring,
      member,
      requiredFor,
      completeLogin,
      startWorkSetup,
      needsWorkSetup,
      finishWorkSetup,
      logOut,
      contactUpdated,
      deleteAccount,
      notice,
      clearNotice,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
