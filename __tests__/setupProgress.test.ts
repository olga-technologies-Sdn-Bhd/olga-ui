import * as Keychain from 'react-native-keychain';
import { loadSetup, pauseSetup, removeSetup, requiresSetup, saveSetup } from '../src/auth/setupProgress';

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

it('keeps the latest skipped answers available without forcing setup on the next login', async () => {
  await requiresSetup('new', true);
  const draft = { required: true, index: 2, answers: { role: 'Founder' }, input: 'Edu', picked: ['AI'] };
  const checkpoint = saveSetup('new', draft);
  await pauseSetup('new', { ...draft, input: 'Education' });
  await checkpoint;
  expect(await requiresSetup('new')).toBe(false);
  expect(await requiresSetup('new', true)).toBe(false);
  expect(await loadSetup('new')).toEqual({ ...draft, required: false, input: 'Education' });
  expect(await loadSetup('other')).toBeUndefined();
});

it('preserves a paused draft through a failed read and clears it only for the member who finishes', async () => {
  await pauseSetup('one', { index: 1, input: 'Example' });
  await pauseSetup('two', { index: 2, input: 'Finance' });
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(new Error('Busy')).mockRejectedValueOnce(new Error('Busy'));
  await expect(loadSetup('one')).rejects.toThrow('Busy');
  expect(await loadSetup('one')).toMatchObject({ required: false, index: 1, input: 'Example' });
  await removeSetup('one');
  expect(await loadSetup('one')).toBeUndefined();
  expect(await loadSetup('two')).toMatchObject({ required: false, index: 2, input: 'Finance' });
});

it('leaves signup required if saving the paused draft fails', async () => {
  await requiresSetup('new', true);
  (Keychain.setGenericPassword as jest.Mock).mockResolvedValueOnce(false);
  await expect(pauseSetup('new', { input: 'Education' })).rejects.toThrow();
  expect(await requiresSetup('new')).toBe(true);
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
