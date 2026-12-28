import React from 'react';
import Renderer from 'react-test-renderer';
import { coreApi } from '../src/api/core';
import { Dialog, type DialogAction } from '../src/components/Dialog';
import { showDialog } from '../src/components/DialogHost';
import { downloadMyData } from '../src/profile/exportMyData';
import { DeleteAccountScreen } from '../src/screens/profile/DeleteAccountScreen';

jest.mock('@react-navigation/native', () => ({ usePreventRemove: jest.fn() }));
const mockDeleteAccount = jest.fn();
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' }, Text: 'Text', View: 'View', StyleSheet: { create: (styles: object) => styles },
}));
jest.mock('lucide-react-native', () => ({ Trash2: 'Trash2' }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/components/BackHeader', () => ({ BackHeader: 'BackHeader' }));
jest.mock('../src/components/Button', () => ({ Button: 'Button' }));
jest.mock('../src/components/Card', () => ({ Card: 'Card' }));
jest.mock('../src/components/Dialog', () => ({ Dialog: 'Dialog' }));
jest.mock('../src/components/Screen', () => ({ Screen: 'Screen' }));
jest.mock('../src/screens/profile/ContactVerificationSheet', () => ({ ContactVerificationSheet: 'Verification' }));
jest.mock('../src/api/client', () => ({ newIdempotencyKey: () => 'key', getMemberId: () => 'member' }));
jest.mock('../src/api/core', () => ({ coreApi: { getMyProfile: jest.fn(async () => ({ email_verified: true })) } }));
jest.mock('../src/errors/deletionReports', () => ({ reportDeletionFailure: jest.fn() }));
jest.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ memberId: 'member', deleteAccount: mockDeleteAccount }) }));
jest.mock('../src/components/DialogHost', () => ({ showDialog: jest.fn() }));
jest.mock('../src/profile/exportMyData', () => ({ downloadMyData: jest.fn() }));

let screen: ReturnType<typeof Renderer.create>;
const dialog = () => screen.root.findByType(Dialog).props;

async function choose(label: string) {
  const action = dialog().actions.find((item: DialogAction) => item.label === label);
  if (!action) throw new Error('Missing action: ' + label);
  await Renderer.act(async () => { action.onPress(); });
}

beforeEach(async () => {
  jest.clearAllMocks();
  const props = { navigation: { goBack: jest.fn() } } as unknown as React.ComponentProps<typeof DeleteAccountScreen>;
  await Renderer.act(async () => { screen = Renderer.create(<DeleteAccountScreen {...props} />); });
  await Renderer.act(async () => { screen.root.findByProps({ track: 'delete_account_confirm' }).props.onPress(); });
  expect(dialog().visible).toBe(true);
  expect(showDialog).not.toHaveBeenCalled();
  expect(coreApi.getMyProfile).not.toHaveBeenCalled();
});

afterEach(async () => {
  await Renderer.act(async () => { screen.unmount(); });
  expect(mockDeleteAccount).not.toHaveBeenCalled();
});

it.each(['Cancel', 'Dismiss', 'Continue to verification'])('%s never requires a download', async choice => {
  if (choice === 'Dismiss') await Renderer.act(async () => { dialog().onDismiss(); });
  else await choose(choice);
  expect(dialog().visible).toBe(false);
  expect(showDialog).not.toHaveBeenCalled();
  expect(downloadMyData).not.toHaveBeenCalled();
  expect(coreApi.getMyProfile).toHaveBeenCalledTimes(choice === 'Cancel' || choice === 'Dismiss' ? 0 : 1);
});

async function download(status: 'saved' | 'failed' | 'empty' | 'cancelled') {
  await choose('Download my data');
  expect(dialog().visible).toBe(false);
  const buttons = jest.mocked(showDialog).mock.calls[0][2]!;
  const format = status === 'empty' ? 'vCard' : 'JSON';
  const select = buttons.find(button => button.text.includes(format))!.onPress!;
  if (status === 'failed') jest.mocked(downloadMyData).mockRejectedValueOnce(new Error('offline'));
  else jest.mocked(downloadMyData).mockResolvedValueOnce({ status, missingContactDetails: 0 });
  await Renderer.act(async () => { select(); });
  expect(downloadMyData).toHaveBeenCalledTimes(1);
  expect(coreApi.getMyProfile).not.toHaveBeenCalled();
}

it.each(['Cancel', 'Continue to verification'])('offers %s after a successful export', async choice => {
  await download('saved');
  expect(dialog().visible).toBe(true);
  expect(dialog().title).toBe('Export ready');
  await choose(choice);
  expect(dialog().visible).toBe(false);
  expect(coreApi.getMyProfile).toHaveBeenCalledTimes(choice === 'Cancel' ? 0 : 1);
});

it('stops when the member cancels sharing the file', async () => {
  await download('cancelled');
  expect(dialog().visible).toBe(false);
});

it('lets the member retry a failed download without starting verification', async () => {
  await download('failed');
  await choose('Retry download');
  expect(showDialog).toHaveBeenCalledTimes(2);
  expect(coreApi.getMyProfile).not.toHaveBeenCalled();
});

it.each(['failed', 'empty'] as const)('allows verification after a %s export', async status => {
  await download(status);
  await choose('Continue to verification');
  expect(coreApi.getMyProfile).toHaveBeenCalledTimes(1);
});
