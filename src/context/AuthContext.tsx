import { AppState } from 'react-native';
import { beginDeletionReceipt, clearDeletionReceipt, deletionConfirmed, pendingReceipt, restoreDeletionReceipt } from '../auth/deletionReceipt';
import { apiSessionRevision, invalidateApiSessionRequests, clearApiSession, getApiSessionToken, getApiSessionMemberId, hasApiSession, onApiSessionRejected, rejectApiSession, restoreApiSession } from '../auth/apiSession';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, newIdempotencyKey, setAccessTokenProvider, setMemberIdProvider, setSessionRejectedHandler, withRetries } from '../api/client';
import { clearCache } from '../api/offlineCache';
import { clearConnectedContacts } from '../sci/connectedContacts';
import { forgetAllSources } from '../sci/contactSources';
import { coreApi, setEmailProofProvider } from '../api/core';
import type { ContactProvider, MemberContactProof, Profile } from '../api/types';
import { clearNearby } from '../nearby/store';
import { registerDevice, removeDevice } from '../chat/device';
import { pushOnSignIn } from '../push/askPush';
import { onPushTokenChange } from '../push/push';
import { clearPendingText } from '../chat/textOutbox';
import {
  AccountDeletionPendingError,
  activateMember,
  deletionPendingNotice,
  isPhoneKey,
  lookupExistingMember,
  MemberApi,
  MemberStore,
  normalizeEmail,
  phoneKey,
  recoverExistingMember,
  refreshMember,
  resolveLogin,
  resolvePhoneLogin,
  StoredMember,
  withMember,
  withoutMember,
} from '../auth/memberSession';
import { loadMemberStore, saveMemberStore } from '../auth/memberStore';
import { normalizePhone, PhoneProof, PhoneProofExpiredError, proofFrom, proofIsFresh, withPhoneRetries } from '../auth/phone';
import { EmailStartResult, EntraLoginOptions, useEntraLogin } from '../auth/useEntraLogin';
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
  // Resolves true when this email already has a member (go straight in),
  // false when name + mobile must be collected.
  login: (options?: EntraLoginOptions) => Promise<boolean>;
  // Continue with Email (in-app OTP via Entra native auth). 'browser' means
  // the tenant doesn't allow native auth yet: call login({ loginHint }).
  startEmail: (email: string) => Promise<EmailStartResult>;
  // Verifies the code; resolves like login() (true = existing member).
  submitEmailCode: (code: string) => Promise<boolean>;
  resendEmailCode: () => Promise<number>;
  cancelEmail: () => void;
  skipEmail: () => Promise<void>;
  // Continue with Phone: a code by text message, checked by Olga.Core
  // (Twilio Verify). The phone, code and proof live in memory only.
  // startPhone throws an ApiError (use phoneProblem for the message).
  startPhone: (phone: string) => Promise<void>;
  resendPhoneCode: () => Promise<void>;
  // Checks the code. 'signIn' then looks the member up: resolves true when
  // the number already has a member (signed in), false when a name is needed.
  // 'verify' only keeps the proof, for the new member's own registration.
  submitPhoneCode: (code: string, purpose: 'signIn' | 'verify') => Promise<boolean>;
  cancelPhone: () => void;
  // Registers the member with Olga.Core using the verified phone (and the
  // verified email, when the member signed in with one). Throws ApiError on
  // failure (calling again reuses the same Idempotency-Key),
  // PhoneProofExpiredError when the number must be verified again, or
  // MemberRecoveryUnavailableError when the email/phone is already registered
  // elsewhere.
  completeOnboarding: (name: string) => Promise<void>;
  // A new member, just registered in this session: Ol-ga asks about their
  // work next (role, company, intent). Not for a recovered existing member.
  needsWorkSetup: boolean;
  finishWorkSetup: () => void;
  logOut: () => Promise<void>;
  contactUpdated: (profile: Profile, provider: ContactProvider, value: string) => Promise<boolean>;
  // Files the deletion request with Core, then signs out and forgets this
  // member on the phone. Throws ApiError on failure (still signed in). Pass
  // the same idempotencyKey when retrying.
  deleteAccount: (idempotencyKey: string, proof: MemberContactProof) => Promise<void>;
  // One-off message for the sign-in screen (after a deletion request).
  notice: string | null;
  clearNotice: () => void;
};

export const DELETION_NOTICE = 'Your account is deactivated and your data is being deleted automatically.';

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
    return withPhoneRetries((timeoutMs) => coreApi.lookupMemberByPhone(phone, verificationToken, { idempotencyKey, timeoutMs }));
  },
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const entra = useEntraLogin();
  const { accessToken, login: entraLogin, logOut: entraLogOut, startEmail, resendEmailCode, cancelEmail } = entra;
  const entraSubmitEmailCode = entra.submitEmailCode;
  const getEmailProof = entra.getEmailProof;
  const [store, setStore] = useState<MemberStore | null>(null);
  const [member, setMember] = useState<StoredMember | null>(null);
  const memberRef = useRef<StoredMember | null>(null);
  const registrationKey = useRef<string | null>(null);
  // The number being verified and, once the code is checked, its proof.
  // Memory only: never stored or logged.
  const phoneRef = useRef<{ phone: string; proof?: PhoneProof } | null>(null);
  const restoreChecked = useRef(false);
  const endingSession = useRef(false);
  const [restoreLookup, setRestoreLookup] = useState(true);
  const [receiptRetry, setReceiptRetry] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);

  const applyMember = useCallback((next: StoredMember | null) => {
    // Imported address books belong to whoever connected them.
    if (next?.member_id !== memberRef.current?.member_id) clearConnectedContacts();
    memberRef.current = next;
    setMember(next);
  }, []);

  const persist = useCallback(async (next: MemberStore) => {
    setStore(next);
    await saveMemberStore(next);
  }, []);

  // The member behind this email asked to be deleted: nothing of them stays on
  // the phone, the session ends and the sign-in screen says why.
  const signOutPendingDeletion = useCallback(
    async (forEmail: string, dueAt?: string) => {
      const latest = await loadMemberStore();
      const cached = latest.members[forEmail];
      if (cached) {
        if (memberRef.current?.member_id === cached.member_id) memberRef.current = null;
        await forgetAllSources(cached.member_id).catch(() => undefined);
        await clearCache(cached.member_id);
        await clearPendingText(cached.member_id).catch(() => false);
        await clearNearby(cached.member_id);
      }
      await clearApiSession();
      await entraLogOut();
      await persist({ ...withoutMember(latest, forEmail), current: null });
      registrationKey.current = null;
      phoneRef.current = null;
      setNotice(deletionPendingNotice(dueAt, isPhoneKey(forEmail) ? 'number' : 'email'));
      applyMember(null);
    },
    [entraLogOut, persist, applyMember]
  );

  // A direct 202 and a recovered receipt use exactly the same cleanup.
  const finishDeletion = useCallback(async (memberId: string) => {
    memberRef.current = null;
    const cleanupFailed = (error: unknown) => reportDeletionFailure('cleanup', 'none', error);
    await clearApiSession().catch(cleanupFailed);
    await forgetAllSources(memberId).catch(cleanupFailed);
    await clearCache(memberId).catch(cleanupFailed);
    await clearPendingText(memberId).catch(cleanupFailed);
    await clearNearby(memberId).catch(cleanupFailed);
    await entraLogOut().catch(cleanupFailed);
    const latest = await loadMemberStore();
    // The member may be cached under both an email address and a phone number.
    const members = Object.fromEntries(Object.entries(latest.members).filter(([, cached]) => cached.member_id !== memberId));
    await persist({ ...latest, members, current: null }).catch(cleanupFailed);
    registrationKey.current = null;
    phoneRef.current = null;
    setNotice(DELETION_NOTICE);
    applyMember(null);
    await clearDeletionReceipt(memberId).catch(cleanupFailed);
  }, [applyMember, entraLogOut, persist]);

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
    setEmailProofProvider(getEmailProof);
  }, [getEmailProof, recoverDeletion]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      const id = memberRef.current?.member_id;
      if (state === 'active' && id && pendingReceipt(id)) void recoverDeletion(id);
    });
    return () => listener.remove();
  }, [recoverDeletion]);

  // This phone, for Ol-ga's device list and push notifications. Asks for
  // notification permission once; registers the phone either way. Best effort.
  const signedInMemberId = member?.member_id;
  useEffect(() => {
    if (!signedInMemberId) return;
    const failed = (e: unknown) => {
      if (__DEV__) console.warn(`Device registration failed (${e instanceof ApiError ? e.code : 'unknown'})`);
    };
    pushOnSignIn()
      .catch(() => null)
      .then((push) => registerDevice(push))
      .catch(failed);
    return onPushTokenChange((push) => {
      registerDevice(push).catch(failed);
    });
  }, [signedInMemberId]);

  useEffect(() => {
    Promise.all([loadMemberStore(), restoreApiSession(), restoreDeletionReceipt()]).then(([loaded]) => setStore(loaded));
  }, []);

  const currentKey = store?.current;
  const [receiptChecked, setReceiptChecked] = useState(false);
  const storesLoaded = !entra.isRestoring && store !== null && receiptChecked;
  // Also covers the member lookup below, so the name question never flashes.
  const isRestoring = !storesLoaded || restoreLookup;
  // The verified email of this session comes from the Entra ID token.
  const email = accessToken && entra.email ? normalizeEmail(entra.email) : null;

  // Reconcile before normal lookup, which may no longer find the erased account.
  useEffect(() => {
    if (!store || entra.isRestoring || receiptChecked || restoreChecked.current) return;
    const key = email ?? store.current;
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
  }, [store, entra.isRestoring, receiptChecked, email, finishDeletion]);

  // App start with a restored session + cached member: go in immediately,
  // then confirm the member with the backend in the background. The session is
  // an Entra one (keyed by its email) or a phone sign-in (keyed by the number).
  useEffect(() => {
    if (!storesLoaded || restoreChecked.current || !store) return;
    restoreChecked.current = true;
    const expectedRevision = apiSessionRevision();
    const stillCurrent = () => expectedRevision === apiSessionRevision();
    const sessionKey = accessToken && email ? email : hasApiSession() ? store.current : null;
    const storedMember = sessionKey ? store.members[sessionKey] : undefined;
    const cached = storedMember && hasApiSession() && getApiSessionMemberId() === storedMember.member_id ? storedMember : undefined;
    if (accessToken && email) {
      // Recheck the identity-to-member binding, since an email may have been
      // changed while this device was signed in. A saved session can still be
      // used offline when the server cannot be reached.
      lookupExistingMember(email, memberApi)
        .then(async (lookup) => {
          if (!stillCurrent()) return;
          if (lookup.status === 'deletion_pending') return signOutPendingDeletion(email, lookup.dueAt);
          if (lookup.status === 'found' && lookup.member.email_verified === true) {
            const latest = await loadMemberStore();
            if (!stillCurrent()) return;
            await persist(withMember({ ...latest, current: email }, email, lookup.member));
            if (stillCurrent()) applyMember(lookup.member);
          } else if (lookup.status === 'unavailable' && cached) {
            if (stillCurrent()) applyMember(cached);
          } else if (cached || lookup.status !== 'not_registered') {
            const latest = await loadMemberStore();
            if (!stillCurrent()) return;
            await persist({ ...withoutMember(latest, email), current: null });
            if (!stillCurrent()) return;
            await entraLogOut();
            if (stillCurrent()) applyMember(null);
            if (lookup.status === 'unavailable') setNotice('Could not check your registered account. Please sign in again when connected.');
          }
        })
        .finally(() => setRestoreLookup(false));
      return;
    }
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
      if (result.status === 'stale') {
        await persist(withoutMember(latest, sessionKey));
        if (stillCurrent()) applyMember(null); // -> onboarding (name + mobile, no new OTP)
      } else if (result.status === 'not_active') {
        // Only an email can be looked up without a fresh code.
        if (!accessToken || !email) return;
        const lookup = await lookupExistingMember(email, memberApi);
        if (lookup.status === 'deletion_pending') await signOutPendingDeletion(email, lookup.dueAt);
      } else {
        await persist(withMember({ ...latest, current: sessionKey }, sessionKey, result.member));
        if (stillCurrent()) applyMember((isPhoneKey(sessionKey) ? result.member.phone_verified : result.member.email_verified) === true ? result.member : null);
      }
    });
  }, [storesLoaded, store, accessToken, email, applyMember, persist, signOutPendingDeletion, entraLogOut]);

  // After Entra (any method) verified the user: find or create their member.
  const finishSignIn = useCallback(
    async (verified: string | null) => {
      const started = Date.now();
      registrationKey.current = null;
      restoreChecked.current = true;
      if (!verified) {
        await entraLogOut();
        applyMember(null);
        throw new ApiError(403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email to continue');
      }
      const phoneProof = phoneRef.current?.proof;
      if (phoneProof) {
        if (!proofIsFresh(phoneProof)) throw new PhoneProofExpiredError();
        const emailProof = getEmailProof();
        if (!emailProof) throw new Error('Email verification is required');
        try {
          const key = newIdempotencyKey();
          const linked = await withPhoneRetries(timeoutMs => coreApi.linkVerifiedEmail(verified, phoneProof.phone, phoneProof.token, emailProof, { idempotencyKey: key, timeoutMs }));
          let next: StoredMember = {
            member_id: linked.member_id, etag: linked.etag, display_name: linked.display_name,
            profile_status: linked.profile_status, phone: phoneProof.phone, email_verified: true, phone_verified: true,
          };
          if (next.profile_status === 'DRAFT') next = await activateMember(next, memberApi);
          const memberKey = normalizeEmail(verified);
          const latest = await loadMemberStore();
          await persist(withMember({ ...latest, current: memberKey }, memberKey, next));
          phoneRef.current = null;
          applyMember(next);
          trackEvent('login');
          return true;
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 404 && error.code === 'MEMBER_NOT_REGISTERED')) throw error;
          // A new phone-first member now has both proofs; the name step completes registration.
          applyMember(null);
          return false;
        }
      }
      let resolved;
      try {
        resolved = await resolveLogin(await loadMemberStore(), verified, memberApi);
      } catch (error) {
        if (error instanceof AccountDeletionPendingError) await signOutPendingDeletion(normalizeEmail(verified), error.dueAt);
        throw error;
      }
      if (resolved.lookup?.status === 'unavailable') {
        await entraLogOut();
        throw new ApiError(503, 'MEMBER_LOOKUP_UNAVAILABLE', 'Could not check the registered account', resolved.lookup.correlationId);
      }
      if (resolved.lookup?.status === 'email_required') {
        await entraLogOut();
        throw new ApiError(403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email to continue');
      }
      if (resolved.member && resolved.member.email_verified !== true) {
        applyMember(null);
        return false;
      }
      await persist(resolved.store);
      applyMember(resolved.member);
      if (resolved.member) trackEvent('login');
      console.info(`[auth] member resolved in ${Date.now() - started} ms (existing=${resolved.member !== null})`);
      return resolved.member !== null;
    },
    [applyMember, persist, signOutPendingDeletion, getEmailProof, entraLogOut]
  );

  const login = useCallback(
    async (options?: EntraLoginOptions) => finishSignIn(await entraLogin(options)),
    [entraLogin, finishSignIn]
  );

  const submitEmailCode = useCallback(
    async (code: string) => finishSignIn(await entraSubmitEmailCode(code)),
    [entraSubmitEmailCode, finishSignIn]
  );

  // After the code was checked and the member looked up by phone.
  const finishPhoneSignIn = useCallback(
    async (proof: PhoneProof) => {
      registrationKey.current = null;
      restoreChecked.current = true;
      let resolved;
      try {
        resolved = await resolvePhoneLogin(await loadMemberStore(), proof.phone, proof.token, memberApi);
      } catch (error) {
        if (error instanceof AccountDeletionPendingError) await signOutPendingDeletion(phoneKey(proof.phone), error.dueAt);
        throw error;
      }
      if (resolved.lookup.status === 'unavailable') {
        throw new ApiError(503, 'MEMBER_LOOKUP_UNAVAILABLE', 'Could not check the registered account', resolved.lookup.correlationId);
      }
      if (!resolved.member || resolved.member.phone_verified !== true) return false;
      await persist(resolved.store);
      phoneRef.current = null; // the proof did its job
      applyMember(resolved.member);
      trackEvent('login');
      return true;
    },
    [applyMember, persist, signOutPendingDeletion]
  );

  const sendCode = useCallback(async (phone: string) => {
    phoneRef.current = null; // a new number (or a resend) starts over
    const idempotencyKey = newIdempotencyKey();
    await withPhoneRetries((timeoutMs) => coreApi.sendPhoneCode(phone, { idempotencyKey, timeoutMs }));
    phoneRef.current = { phone };
  }, []);

  const startPhone = useCallback(
    async (rawPhone: string) => {
      const phone = normalizePhone(rawPhone);
      if (!phone) throw new ApiError(400, 'MEMBER_PHONE_INVALID', 'Phone is not E.164');
      registrationKey.current = null;
      await sendCode(phone);
    },
    [sendCode]
  );

  const resendPhoneCode = useCallback(async () => {
    const phone = phoneRef.current?.phone;
    if (!phone) throw new PhoneProofExpiredError();
    await sendCode(phone);
  }, [sendCode]);

  const submitPhoneCode = useCallback(
    async (code: string, purpose: 'signIn' | 'verify') => {
      const pending = phoneRef.current;
      if (!pending) throw new PhoneProofExpiredError();
      // This code is one action: a new key, kept for every retry of it.
      const idempotencyKey = newIdempotencyKey();
      const checked = await withPhoneRetries((timeoutMs) => coreApi.checkPhoneCode(pending.phone, code, { idempotencyKey, timeoutMs }));
      const proof = proofFrom(pending.phone, checked);
      phoneRef.current = { phone: pending.phone, proof };
      registrationKey.current = null; // a new proof is a new registration request
      return purpose === 'verify' ? false : finishPhoneSignIn(proof);
    },
    [finishPhoneSignIn]
  );

  const cancelPhone = useCallback(() => {
    phoneRef.current = null;
    registrationKey.current = null;
  }, []);

  const [needsWorkSetup, setNeedsWorkSetup] = useState(false);
  const finishWorkSetup = useCallback(() => setNeedsWorkSetup(false), []);

  const skipEmail = useCallback(async () => {
    cancelEmail();
    await entraLogOut();
    registrationKey.current = null;
  }, [cancelEmail, entraLogOut]);

  const completeOnboarding = useCallback(
    async (enteredName: string) => {
      const pendingPhone = phoneRef.current;
      const proof = pendingPhone?.proof;
      if (pendingPhone && !proofIsFresh(proof)) {
        phoneRef.current = null;
        registrationKey.current = null;
        throw new PhoneProofExpiredError();
      }
      const emailProof = email ? getEmailProof() : null;
      if (email && !emailProof) throw new Error('Verify your email before completing registration');
      if (!email && !proof) throw new PhoneProofExpiredError();
      const memberKey = email ?? phoneKey(proof!.phone);
      registrationKey.current ??= newIdempotencyKey();

      let next: StoredMember;
      let recovered = false;
      try {
        // Same key on every attempt, so a retry never creates a second member.
        const key = registrationKey.current;
        const registered = await withPhoneRetries((timeoutMs) =>
          coreApi.registerMember(
            {
              display_name: enteredName,
              ...(email ? { email } : {}),
              ...(proof ? { phone: proof.phone, phone_verification_token: proof.token } : {}),
              visibility: 'MEMBERS',
            },
            { idempotencyKey: key, timeoutMs, ...(emailProof ? { headers: { Authorization: `Bearer ${emailProof}` } } : {}) }
          )
        );
        next = await activateMember(
          {
            member_id: registered.member_id,
            etag: registered.etag,
            display_name: enteredName,
            phone: proof?.phone,
            email_verified: Boolean(emailProof),
            phone_verified: Boolean(proof),
            profile_status: registered.profile_status,
          },
          memberApi
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 403 && error.code.startsWith('PHONE_VERIFICATION_')) {
          // The proof was refused (expired, or for another number): verify again.
          phoneRef.current = null;
          registrationKey.current = null;
          throw error;
        }
        if (error instanceof ApiError && error.status === 409) {
          console.warn(`Member registration conflict (${error.code}), correlation_id=${error.correlationId}`);
          registrationKey.current = null;
          // Existing member as the server has it (lookup already activated a
          // DRAFT); the name/mobile just typed are not applied.
          try {
            if (email && emailProof && proof) {
              const linked = await coreApi.linkVerifiedEmail(email, proof.phone, proof.token, emailProof);
              next = {
                member_id: linked.member_id, etag: linked.etag, display_name: linked.display_name,
                profile_status: linked.profile_status, phone: proof.phone, email_verified: true, phone_verified: true,
              };
              if (next.profile_status === 'DRAFT') next = await activateMember(next, memberApi);
            } else {
              next = await recoverExistingMember(email, error, memberApi, proof);
            }
            recovered = true;
          } catch (recoverError) {
            if (recoverError instanceof AccountDeletionPendingError) await signOutPendingDeletion(memberKey, recoverError.dueAt);
            throw recoverError;
          }
        } else {
          throw error;
        }
      }

      const latest = await loadMemberStore();
      await persist(withMember({ ...latest, current: memberKey }, memberKey, next));
      registrationKey.current = null;
      phoneRef.current = null;
      applyMember(next);
      if (!recovered) setNeedsWorkSetup(true);
    },
    [email, getEmailProof, applyMember, persist, signOutPendingDeletion]
  );

  const logOut = useCallback(async () => {
    if (endingSession.current) return;
    endingSession.current = true;
    invalidateApiSessionRequests();
    try {
      setNeedsWorkSetup(false);
      // Revoke the server session before clearing this device.
      await removeDevice().catch(() => {});
      await coreApi.revokeSession().catch(() => {});
      await clearApiSession();
      // What was kept on the phone for offline use goes with the session.
      memberRef.current = null;
      clearConnectedContacts();
      if (member?.member_id) await forgetAllSources(member.member_id).catch(() => undefined);
      if (member?.member_id) await Promise.all([clearCache(member.member_id), clearPendingText(member.member_id).catch(() => false)]);
      await entraLogOut();
      // Keep the member records so the same email signs straight back in.
      const latest = await loadMemberStore();
      await persist({ ...latest, current: null });
      registrationKey.current = null;
      phoneRef.current = null;
      applyMember(null);
    } finally { endingSession.current = false; }
  }, [entraLogOut, applyMember, persist, member?.member_id]);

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
    const key = email ?? latest.current;
    const members = Object.fromEntries(Object.entries(latest.members).filter(([, cached]) => cached.member_id !== current.member_id));
    const changedLogin = key && (isPhoneKey(key)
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
  }, [email, persist, logOut, applyMember]);

  const deleteAccount = useCallback(
    async (idempotencyKey: string, proof: MemberContactProof) => {
      const memberId = member?.member_id;
      const memberKey = email ?? currentKey;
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
    [member?.member_id, email, currentKey, applyMember, persist, finishDeletion, recoverDeletion]
  );

  const value = useMemo<AuthState>(
    () => ({
      // An Entra session, or a member who signed in with a phone code.
      isAuthenticated: Boolean(email) || member !== null,
      isRestoring,
      needsOnboarding: Boolean(email) && !member,
      email,
      memberId: member?.member_id ?? null,
      name: member?.display_name ?? null,
      mobile: member?.phone ?? null,
      login,
      startEmail,
      submitEmailCode,
      resendEmailCode,
      cancelEmail,
      skipEmail,
      startPhone,
      resendPhoneCode,
      submitPhoneCode,
      cancelPhone,
      completeOnboarding,
      needsWorkSetup,
      finishWorkSetup,
      logOut,
      contactUpdated,
      deleteAccount,
      notice,
      clearNotice,
    }),
    [
      accessToken,
      isRestoring,
      member,
      email,
      login,
      startEmail,
      submitEmailCode,
      resendEmailCode,
      cancelEmail,
      skipEmail,
      startPhone,
      resendPhoneCode,
      submitPhoneCode,
      cancelPhone,
      completeOnboarding,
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
