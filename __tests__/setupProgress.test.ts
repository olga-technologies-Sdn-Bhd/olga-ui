import * as Keychain from 'react-native-keychain';
import { loadSetup, removeSetup, requiresSetup, saveSetup } from '../src/auth/setupProgress';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}));

beforeEach(() => {
  const entries = new Map<string, string>();
  (Keychain.getGenericPassword as jest.Mock).mockImplementation(async ({ service }) =>
    entries.has(service) ? { password: entries.get(service) } : false);
  (Keychain.setGenericPassword as jest.Mock).mockImplementation(async (_, data, { service }) => {
    entries.set(service, data);
    return true;
  });
  (Keychain.resetGenericPassword as jest.Mock).mockImplementation(async ({ service }) => entries.delete(service));
});

it('keeps existing accounts and their optional drafts outside mandatory signup', async () => {
  expect(await requiresSetup('existing')).toBe(false);
  await saveSetup('existing', { index: 2, thread: [] });
  expect(await requiresSetup('existing')).toBe(false);
  expect(await loadSetup('existing')).toEqual({ index: 2, thread: [] });
});

it('resumes only the signing-in member and replaces answers with the contacts checkpoint', async () => {
  expect(await requiresSetup('new', true)).toBe(true);
  expect(await requiresSetup('new')).toBe(true);
  const draft = { required: true, index: 2, input: 'Education', answers: { company: 'Example' } };
  await saveSetup('new', draft);
  expect(await requiresSetup('other')).toBe(false);
  expect(await requiresSetup('new')).toBe(true);
  // An interrupted login retry must not reset the saved answers.
  expect(await requiresSetup('new', true)).toBe(true);
  expect(await loadSetup('new')).toEqual(draft);
  await saveSetup('new', { required: true, contacts: true });
  expect(await requiresSetup('new')).toBe(true);
  expect(await loadSetup('new')).toEqual({ required: true, contacts: true });
  await removeSetup('new');
  expect(await requiresSetup('new')).toBe(false);
});

it('does not mistake a transient storage error for a finished signup', async () => {
  await requiresSetup('new', true);
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(new Error('Unavailable'));
  expect(await requiresSetup('new')).toBe(true);
});

it('does not resurrect a finished draft after a queued write', async () => {
  const pending = saveSetup('new', { required: true, index: 3 });
  await removeSetup('new');
  await pending;
  expect(await loadSetup('new')).toBeUndefined();
});
