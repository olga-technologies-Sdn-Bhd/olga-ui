import * as Keychain from 'react-native-keychain';
import type { MemberPrefs } from '../src/context/PrefsContext';
import { loadMemberPrefs, removeMemberPrefs, saveMemberPrefs } from '../src/context/memberPrefsStore';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}));

let stored: string | undefined;
beforeEach(() => {
  jest.clearAllMocks();
  (Keychain.getGenericPassword as jest.Mock).mockImplementation(async () => stored ? { password: stored } : false);
  (Keychain.setGenericPassword as jest.Mock).mockImplementation(async (_user, data) => {
    stored = data;
    return true;
  });
  (Keychain.resetGenericPassword as jest.Mock).mockImplementation(async () => {
    stored = undefined;
    return true;
  });
});

it('erases meeting and contact notes without losing another member or replaying late writes', async () => {
  const notes: MemberPrefs = {
    meetingNotes: { m: 'private' }, contactNotes: { c: { note: 'private' } }, meetings: {},
    goLiveColor: 'charcoal', liveDuration: 30, tipsDone: {}, seenUpdates: [],
    privacy: { paused: false, commitFrom: 'fits', showIntent: true },
    filters: { minMatch: 74, lookingFor: [], industries: [], seniority: 'director', allowNearMatches: false, shareIntentChanges: false },
  };
  stored = JSON.stringify({ deleted: notes, peer: { liveDuration: 30 } });
  const updated = { ...notes, liveDuration: 60, meetingNotes: {}, contactNotes: {} };
  await Promise.all([
    saveMemberPrefs('deleted', notes),
    removeMemberPrefs('deleted'),
    saveMemberPrefs('peer', updated),
    saveMemberPrefs('deleted', notes),
  ]);
  expect(JSON.parse(stored!)).toEqual({ peer: updated });
  expect(await loadMemberPrefs('peer')).toEqual(updated);
  expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
});

it('removes the last entry and can repeat cleanup after a recovered receipt', async () => {
  stored = JSON.stringify({ last: { meetings: { m: { note: 'private' } } } });
  await removeMemberPrefs('last');
  await removeMemberPrefs('last');
  expect(stored).toBeUndefined();
  expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: 'olga.prefs' });
  expect(Keychain.resetGenericPassword).toHaveBeenCalledTimes(1);
});

it('retries a transient Keychain failure before completing cleanup', async () => {
  stored = JSON.stringify({ retry: { contactNotes: { c: { note: 'private' } } }, peer: { liveDuration: 30 } });
  (Keychain.setGenericPassword as jest.Mock).mockResolvedValueOnce(false);
  await removeMemberPrefs('retry');
  expect(JSON.parse(stored!)).toEqual({ peer: { liveDuration: 30 } });
});

it('does not overwrite other preferences after a failed read', async () => {
  stored = JSON.stringify({ peer: { liveDuration: 30 } });
  (Keychain.getGenericPassword as jest.Mock)
    .mockRejectedValueOnce(new Error('locked'))
    .mockRejectedValueOnce(new Error('locked'));
  await expect(removeMemberPrefs('unreadable')).rejects.toThrow('locked');
  expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
  expect(await loadMemberPrefs('peer')).toEqual({ liveDuration: 30 });
});
