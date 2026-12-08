import { removeStagedAttachment, stageAttachment } from '../src/chat/attachmentOutbox';
import { clearPendingText, loadPendingText, patchPendingText, queuePendingAttachment, queuePendingText, removePendingText, type PendingText } from '../src/chat/textOutbox';

jest.mock('../src/chat/attachmentOutbox', () => ({
  prepareUploadDirectory: jest.fn(async () => {}),
  removeStagedAttachment: jest.fn(async () => {}),
  stageAttachment: jest.fn(async () => ({ key: 'device-key', nonce: 'file-nonce' })),
}));

jest.mock('react-native-keychain', () => {
  const stored = new Map<string, string>();
  return {
    ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
    getGenericPassword: jest.fn(async ({ service }: { service: string }) =>
      stored.has(service) ? { password: stored.get(service) } : false),
    setGenericPassword: jest.fn(async (_username: string, password: string, { service }: { service: string }) => {
      stored.set(service, password);
      return { service };
    }),
    resetGenericPassword: jest.fn(async ({ service }: { service: string }) => stored.delete(service)),
  };
});

const message: PendingText = {
  message_id: 'message-1',
  idempotencyKey: 'key-1',
  body: 'Meet at the venue?',
  client_sent_at: '2026-12-07T10:00:00Z',
  status: 'pending',
  attempts: 0,
  retryable: true,
};

it('restores the original identity and deduplicates concurrent inserts', async () => {
  await Promise.all([
    queuePendingText('member-a', 'chat-a', message),
    queuePendingText('member-a', 'chat-a', message),
  ]);
  await expect(loadPendingText('member-a', 'chat-a')).resolves.toEqual([message]);
  await expect(loadPendingText('member-b', 'chat-a')).resolves.toEqual([]);
  await expect(loadPendingText('member-a', 'chat-b')).resolves.toEqual([]);
  await patchPendingText('member-a', 'chat-a', message.message_id, { status: 'failed', attempts: 3 });
  await expect(loadPendingText('member-a', 'chat-a')).resolves.toEqual([{ ...message, status: 'failed', attempts: 3 }]);
  await removePendingText('member-a', 'chat-a', new Set([message.message_id]));
  await expect(loadPendingText('member-a', 'chat-a')).resolves.toEqual([]);
});

it('clears the member outbox without touching a different member', async () => {
  await queuePendingText('member-c', 'chat-c', message);
  await queuePendingText('member-d', 'chat-c', message);
  await clearPendingText('member-c');
  await expect(loadPendingText('member-c', 'chat-c')).resolves.toEqual([]);
  await expect(loadPendingText('member-d', 'chat-c')).resolves.toEqual([message]);
  await clearPendingText('member-d');
});

it('restores an attachment with both keys and its uploaded asset but without a temporary picker URI', async () => {
  const file = { uri: 'file:///cache/photo.jpg', type: 'image/jpeg', name: 'photo.jpg' };
  const queued = await queuePendingAttachment('member-e', 'chat-e', message, file, 'upload-key');
  expect(stageAttachment).toHaveBeenCalledWith(message.message_id, file);
  expect(queued.local.uri).toBe(file.uri);

  await patchPendingText('member-e', 'chat-e', message.message_id, { file: { ...queued, fileAssetId: 'asset-1', progress: 1 } });
  await expect(loadPendingText('member-e', 'chat-e')).resolves.toEqual([{
    ...message,
    file: { local: { ...file, uri: '' }, staging: queued.staging, uploadKey: 'upload-key', fileAssetId: 'asset-1' },
  }]);
  await removePendingText('member-e', 'chat-e', new Set([message.message_id]));
  expect(removeStagedAttachment).toHaveBeenCalledWith(message.message_id);
  await expect(loadPendingText('member-e', 'chat-e')).resolves.toEqual([]);
});

it('clears queued attachment files when signing out', async () => {
  const queued = { ...message, message_id: 'logout-attachment' };
  await queuePendingAttachment('member-f', 'chat-f', queued, { uri: 'file:///cache/a.pdf', type: 'application/pdf', name: 'a.pdf' }, 'upload-key');
  await clearPendingText('member-f');
  expect(removeStagedAttachment).toHaveBeenCalledWith(queued.message_id);
  await expect(loadPendingText('member-f', 'chat-f')).resolves.toEqual([]);
});
